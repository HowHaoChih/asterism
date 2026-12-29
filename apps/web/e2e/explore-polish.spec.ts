import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import { MIXED_INPUT, openMixed, type MixedInput } from "./support/mixedInput";

/**
 * The part of Explore above the list: the checklist, one row of tools and the panels they fold
 * out, and the phone layout, where they wait in a sheet. Geometry, focus and motion are measured on the rendered page. Fully offline.
 */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const TOOLS = ["daily-brief-toggle", "cross-community-gems-toggle", "open-contribution-radar"];

let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  // A phone keeps the tools behind "more".
  if (page.viewportSize()!.width < 768) {
    await page.getByTestId("explore-more-button").click();
    await page
      .getByTestId("explore-more-sheet")
      .evaluate((el) => Promise.allSettled(el.getAnimations().map((animation) => animation.finished)));
  }
  await expect(page.getByTestId("onboarding-checklist-card")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function openPanels(page: Page) {
  await page.getByTestId("daily-brief-toggle").click();
  await expect(page.getByTestId("daily-brief-card")).toBeVisible();
  await page.getByTestId("cross-community-gems-toggle").click();
  await expect(page.getByTestId("cross-community-gem-card").first()).toBeVisible();
  await page.getByTestId("onboarding-toggle-collapse").click();
  await expect(page.getByTestId("onboarding-steps")).toBeVisible();
}

const boxesOf = (page: Page, ids: string[]) =>
  page.evaluate(
    (list) =>
      list.map((id) => {
        const { left, right, top, width, height } = document
          .querySelector(`[data-testid="${id}"]`)!
          .getBoundingClientRect();
        return { id, left, right, top, width, height };
      }),
    ids,
  );

const topOf = async (page: Page, id: string) => (await boxesOf(page, [id]))[0]!.top;

/** Neither the page nor anything in the tools reaches past its edge. */
async function expectFits(page: Page) {
  const wide = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    const tools = document.querySelector('[data-testid="explore-tools"]')!;
    const edge = tools.getBoundingClientRect().right + 0.5;
    return {
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main.scrollWidth - main.clientWidth,
      blocks: [...tools.querySelectorAll("*")]
        .filter((el) => el.getBoundingClientRect().right > edge)
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ page: 0, main: 0, blocks: [] });
}

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale });

    test("the tools share one row, so the list starts at one height", async ({ page }) => {
      await openApp(page);
      for (const width of [768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const where = `${locale} at ${width}px`;
        const [tools, card, ...buttons] = await boxesOf(page, [
          "explore-tools",
          "onboarding-checklist-card",
          ...TOOLS,
        ]);
        // The same numbers in every language: a second row of buttons would add to them.
        expect(tools!.height, where).toBeCloseTo(width >= 1024 ? 44 : 80, 0);
        expect(card!.width, `${where}: the checklist stays readable`).toBeGreaterThanOrEqual(220);
        for (const [index, button] of buttons.entries()) {
          expect(button.top, `${where}: ${button.id}`).toBeCloseTo(buttons[0]!.top, 0);
          expect(button.left, `${where}: ${button.id}`).toBeGreaterThanOrEqual(
            index ? buttons[index - 1]!.right : tools!.left,
          );
          expect(button.width, `${where}: ${button.id}`).toBeGreaterThanOrEqual(70);
        }
        await expectFits(page);
      }
    });

    test.describe("on a phone", () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

      test("the open panels fit and the controls suit a finger", async ({ page }) => {
        await openApp(page);
        const rows = await page
          .getByTestId("explore-toolbar")
          .evaluate((el) => new Set([...el.querySelectorAll("button, select, input")].map((c) => Math.round(c.getBoundingClientRect().bottom))).size);
        expect(rows, "lines of the filter bar").toBe(1);
        await openPanels(page);
        await expectFits(page);
        const small = await page.evaluate(() =>
          [
            ...document.querySelectorAll<HTMLElement>(
              '[data-testid="explore-tools"] :is(.btn-primary, .btn-secondary, .btn-ghost), [data-testid="explore-toolbar"] :is(.btn-ghost, select, input)',
            ),
          ]
            .filter((el) => el.getBoundingClientRect().height < 44 - 0.5)
            .map((el) => `${el.getBoundingClientRect().height} ${el.outerHTML.slice(0, 100)}`),
        );
        expect(small).toEqual([]);
      });

      for (const width of [360, 640]) {
        test(`every tool is in reach at ${width}px, by finger and by keyboard`, async ({ page }) => {
          await page.setViewportSize({ width, height: 844 });
          await openApp(page);
          const sheet = page.getByTestId("explore-more-sheet");
          const where = `${locale} at ${width}px`;
          for (const id of ["explore-undo-last", ...TOOLS]) {
            const target = page.getByTestId(id);
            await target.scrollIntoViewIfNeeded();
            await expect(target, `${where}: ${id}`).toBeInViewport({ ratio: 1 });
            // The whole 44px answer, not just the middle.
            const misses = await target.evaluate((el) => {
              const { left, right, top, bottom, height } = el.getBoundingClientRect();
              const points = [[left + 4, top + 1], [right - 4, top + 1], [left + 4, bottom - 1], [right - 4, bottom - 1]];
              return [
                ...(height < 43.5 ? [`only ${height}px high`] : []),
                ...points.filter(([x, y]) => !el.contains(document.elementFromPoint(x!, y!))).map(String),
              ];
            });
            expect(misses, `${where}: ${id}`).toEqual([]);
          }
          const cut = await sheet.evaluate((el) =>
            [...el.querySelectorAll<HTMLElement>(".explore-tool-label")]
              .filter((label) => label.scrollWidth > label.clientWidth + 1)
              .map((label) => label.textContent),
          );
          expect(cut, `${where}: names cut off`).toEqual([]);
          await expectFits(page);

          await page.getByTestId("onboarding-dismiss").focus();
          for (const id of TOOLS) {
            await page.keyboard.press("Tab");
            await expect(page.getByTestId(id), where).toBeFocused();
          }
          // The last tool is the end of the sheet: the focus stays inside.
          await page.keyboard.press("Tab");
          expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
          await page.keyboard.press("Escape");
          await expect(sheet).toHaveCount(0);
          await expect(page.getByTestId("explore-more-button")).toBeFocused();
        });
      }
    });
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("the keyboard opens the tools in reading order, with a visible ring", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("onboarding-dismiss").focus();
        for (const id of TOOLS) {
          await page.keyboard.press("Tab");
          const tool = page.getByTestId(id);
          await expect(tool).toBeFocused();
          await expect(tool).toHaveCSS("outline-style", "solid");
          await expect(tool).toHaveCSS("outline-width", "2px");
        }
        const gems = page.getByTestId("cross-community-gems-toggle");
        const before = await topOf(page, "cross-community-gems-toggle");
        await gems.focus();
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("cross-community-gem-card").first()).toBeVisible();
        await expect(gems).toBeFocused();
        expect(await topOf(page, "cross-community-gems-toggle")).toBeCloseTo(before, 0);
        // The panel is below the whole row, not between two buttons. In the list of a phone it is
        // right below its own button.
        const phone = width < 768;
        const [row, panel] = await boxesOf(page, [
          phone ? "cross-community-gems-toggle" : "open-contribution-radar",
          "cross-community-gems-panel",
        ]);
        expect(panel!.top).toBeGreaterThanOrEqual(row!.top + row!.height);
        await expectFits(page);

        // The same without the checklist, and with a second panel: always in the order of the row.
        await page.getByTestId("onboarding-dismiss").click();
        await page.getByTestId("daily-brief-toggle").click();
        await expect(page.getByTestId("daily-brief-card")).toBeVisible();
        const [last, brief, second] = await boxesOf(page, [
          phone ? "daily-brief-toggle" : "open-contribution-radar",
          "daily-brief-card",
          "cross-community-gems-panel",
        ]);
        expect(brief!.top).toBeGreaterThanOrEqual(last!.top + last!.height);
        expect(second!.top).toBeGreaterThanOrEqual(brief!.top + brief!.height);
      });

      test("copying and finishing the brief moves nothing it does not have to", async ({ page, context }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        await openApp(page);
        await page.getByTestId("daily-brief-toggle").click();
        await expect(page.getByTestId("daily-brief-card")).toBeVisible();
        // Against the tools, because a click may scroll the page.
        const next = width < 768 ? "open-contribution-radar" : "explore-toolbar";
        const start = async () => (await topOf(page, next)) - (await topOf(page, "explore-tools"));
        const before = await start();
        await page.getByTestId("daily-brief-copy").click();
        await expect(page.getByTestId("daily-brief-message")).not.toBeEmpty();
        expect(await start()).toBeCloseTo(before, 0);
        const [done, copy, download] = await boxesOf(page, [
          "daily-brief-done",
          "daily-brief-copy",
          "daily-brief-download",
        ]);
        expect(copy!.top).toBeCloseTo(download!.top, 0);
        if (width >= 640) expect(done!.top).toBeCloseTo(copy!.top, 0);
        else expect(done!.width).toBeGreaterThan(copy!.width + download!.width);
      });
    });
  }
}

test("a panel fades in, but not for readers who asked for less motion", async ({ page }) => {
  const panel = page.locator(".explore-tool-panel");
  for (const [reducedMotion, animation] of [
    ["no-preference", "explore-tool-reveal"],
    ["reduce", "none"],
  ] as const) {
    await page.emulateMedia({ reducedMotion });
    await openApp(page);
    await expect(page.getByTestId("onboarding-progress").locator("> *")).toHaveCSS(
      "transition-property",
      reducedMotion === "reduce" ? "none" : "width",
    );
    await page.getByTestId("daily-brief-toggle").click();
    await expect(panel).toHaveCSS("animation-name", animation);
  }
});

test.describe("names", () => {
  test.use({ locale: "en", viewport: { width: 800, height: 900 } });

  test("a shortened name is still announced in full", async ({ page }) => {
    await openApp(page);
    for (const name of ["Daily brief", "Cross-community gems", "Contribution Radar"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }
    const lead = page.getByTestId("cross-community-gems-toggle").locator(".explore-tool-lead");
    expect((await lead.boundingBox())!.width).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect((await lead.boundingBox())!.width).toBeGreaterThan(50);
  });

  test("a phone shows and announces the whole name", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    for (const name of ["Daily brief", "Cross-community gems", "Contribution Radar"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }
    const lead = page.getByTestId("cross-community-gems-toggle").locator(".explore-tool-lead");
    expect((await lead.boundingBox())!.width).toBeGreaterThan(50);
  });
});

async function touch(session: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) {
  await session.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }],
  });
}

for (const [width, height] of [
  [390, 844],
  [412, 915],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`phone ${width}x${height} ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme, hasTouch: true, isMobile: true });

      test.beforeEach(async ({ page }) => {
        await page.goto("/");
        await expect(page.getByTestId("repo-row").first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
      });

      test("the first card starts high and everything suits a finger", async ({ page }, info) => {
        const first = (await page.getByTestId("repo-row").first().boundingBox())!;
        info.annotations.push({ type: "first card y", description: String(first.y) });
        console.log(`first card at ${width}px: y=${first.y}`);
        expect(first.y).toBeLessThanOrEqual(205);

        const search = page.getByTestId("explore-toolbar").getByRole("searchbox");
        await expect(search).toHaveAttribute("enterkeyhint", "search");
        expect(await search.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
        const small = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('[data-testid="explore-toolbar"] :is(button, input), .explore-chrome button, .explore-card-foot button')]
            .filter((el) => el.getBoundingClientRect().height < 43.5)
            .map((el) => `${el.getBoundingClientRect().height} ${el.outerHTML.slice(0, 100)}`),
        );
        expect(small).toEqual([]);
        await page.screenshot({ path: info.outputPath("explore.png") });

        await search.fill("zzzz");
        await search.press("Enter");
        await expect(search).not.toBeFocused();
        await expect(page.getByTestId("repo-row")).toHaveCount(0);
      });

      test("the filters are a draft until they are applied", async ({ page }, info) => {
        await page.getByRole("tab").nth(1).tap();
        const opener = page.getByTestId("explore-filter-button");
        const sheet = page.getByTestId("explore-filter-sheet");
        const people = sheet.locator('[name="minTastemakers"]');
        const stars = sheet.locator('[name="maxGemStars"]');
        const typeInto = async (field: typeof people, text: string) => {
          await field.fill("");
          for (let i = 0; i < text.length; i += 1) {
            await field.pressSequentially(text[i]!);
            await expect(field).toHaveValue(text.slice(0, i + 1));
          }
        };

        await opener.tap();
        await sheet.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)));
        const box = (await sheet.boundingBox())!;
        expect(box.y + box.height).toBeCloseTo(height, 0);
        expect(box.width).toBeCloseTo(width, 0);
        await page.screenshot({ path: info.outputPath("filters.png") });
        const before = [await people.inputValue(), await stars.inputValue()];

        await typeInto(people, "15");
        await typeInto(stars, "800");
        await sheet.getByRole("button", { name: "取消" }).tap();
        await expect(sheet).toHaveCount(0);
        await expect(opener).toHaveAccessibleName("篩選");
        await opener.tap();
        expect([await people.inputValue(), await stars.inputValue()]).toEqual(before);

        await typeInto(people, "15");
        await typeInto(stars, "8");
        await sheet.getByRole("button", { name: "套用" }).tap();
        await expect(sheet.getByRole("alert")).toHaveText("請輸入 50–50000");
        await expect(stars).toBeFocused();
        await typeInto(stars, "800");
        await sheet.getByRole("button", { name: "套用" }).tap();
        await expect(sheet).toHaveCount(0);
        await expect(opener).toHaveAccessibleName("篩選，已套用 2 項");
        await opener.tap();
        await expect(people).toHaveValue("15");
        await expect(stars).toHaveValue("800");
      });

      test("a decision can be undone long after its message", async ({ page }, info) => {
        const row = page.getByTestId("repo-row").first();
        const card = page.locator(`li[data-repo="${await row.getAttribute("data-repo")}"]`);
        await card.getByRole("button", { name: /^略過/ }).tap();
        await expect(card).toHaveCount(0);
        await expect(page.locator(".toast-pill")).toHaveCount(0, { timeout: 20_000 });

        await page.getByTestId("explore-more-button").tap();
        await page.getByTestId("explore-more-sheet").evaluate((el) =>
          Promise.allSettled(el.getAnimations().map((a) => a.finished)),
        );
        await page.screenshot({ path: info.outputPath("more.png") });
        await page.getByTestId("explore-undo-last").tap();
        await expect(page.getByTestId("explore-more-sheet")).toHaveCount(0);
        await expect(card).toBeVisible();

        await page.getByTestId("explore-more-button").tap();
        await page.getByTestId("explore-undo-last").tap();
        await expect(page.getByTestId("explore-undo-last")).toContainText("沒有可復原的操作");
      });

      test("selecting ends with Escape or back, ticked or not, one layer at a time", async ({ page }) => {
        const boxes = page.getByTestId("row-checkbox");
        const bar = page.getByTestId("batch-action-bar");
        const more = page.getByTestId("explore-more-sheet");
        const start = async () => {
          await page.getByTestId("explore-more-button").tap();
          await more.getByRole("button", { name: "選取多個" }).tap();
          await expect(more).toHaveCount(0);
          await expect(bar).toContainText("已選 0 個");
        };
        const ended = async () => {
          await expect(bar).toHaveCount(0);
          await expect(boxes).toHaveCount(0);
          await expect(page.getByTestId("repo-row").first()).toBeVisible();
        };
        await expect(boxes).toHaveCount(0);
        for (const leave of [
          () => page.keyboard.press("Escape"),
          () => page.goBack(),
          // The entry point of the Android back key.
          () => page.evaluate(() => window.asterismDispatchBack!()),
        ]) {
          for (const ticked of [false, true]) {
            await start();
            if (ticked) {
              await boxes.first().tap();
              await expect(bar).toContainText("已選 1 個");
            }
            await leave();
            await ended();
          }
        }

        // A sheet over the selection closes first and leaves the ticks alone.
        await start();
        await boxes.first().tap();
        for (const leave of [
          () => page.keyboard.press("Escape"),
          () => page.evaluate(() => window.asterismDispatchBack!()),
        ]) {
          await page.getByTestId("explore-more-button").tap();
          await expect(more).toBeVisible();
          await leave();
          await expect(more).toHaveCount(0);
          await expect(bar).toContainText("已選 1 個");
        }
        await page.evaluate(() => window.asterismDispatchBack!());
        await ended();
      });

      test("a check box answers on 44x44px and leaves the name alone", async ({ page }, info) => {
        await page.getByTestId("explore-more-button").tap();
        await page.getByRole("button", { name: "選取多個" }).tap();
        await expect(page.getByTestId("explore-more-sheet")).toHaveCount(0);
        for (const lead of [true, false]) {
          const row = page
            .locator(lead ? '[data-testid="repo-row"][data-lead]' : '[data-testid="repo-row"]:not([data-lead])')
            .first();
          await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          const box = row.getByTestId("row-checkbox");
          const name = row.locator("[data-row-open]");
          const target = (await box.boundingBox())!;
          const text = (await name.boundingBox())!;
          expect(target.width).toBeGreaterThanOrEqual(44);
          expect(target.height).toBeGreaterThanOrEqual(44);
          expect(target.x).toBeGreaterThanOrEqual(0);
          expect(text.x).toBeGreaterThanOrEqual(target.x + target.width);
          let on = false;
          for (const [x, y] of [[1, 1], [43, 1], [1, 43], [43, 43], [22, 22]] as const) {
            await page.touchscreen.tap(target.x + x, target.y + y);
            on = !on;
            await expect(box, `${x},${y}`).toHaveAttribute("aria-checked", String(on));
          }
          if (lead) await page.screenshot({ path: info.outputPath("selecting.png") });
          // The very start of the name opens the project and ticks nothing.
          await page.touchscreen.tap(text.x + 1, text.y + text.height / 2);
          await expect(page.getByTestId("triage-drawer")).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(page.getByTestId("triage-drawer")).toHaveCount(0);
          await expect(box).toHaveAttribute("aria-checked", "true");
          await box.tap();
        }
      });

      test("a card resists a long pull, and scrolling or turning back decides nothing", async ({ page, context }) => {
        const session = await context.newCDPSession(page);
        const row = page.getByTestId("repo-row").first();
        const card = page.locator(`li[data-repo="${await row.getAttribute("data-repo")}"]`);
        const box = (await card.boundingBox())!;
        const x = 60;
        const y = Math.round(box.y + 30);

        await touch(session, "touchStart", x, y);
        await touch(session, "touchMove", x + 40, y);
        await touch(session, "touchMove", x + 300, y);
        // The row has followed once it says so; the transform is set in the same commit.
        await expect(card).toHaveAttribute("data-swipe-ready", "true");
        const shift = await card.locator(".explore-swipe-content").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).e);
        expect(shift).toBeGreaterThan(88);
        expect(shift).toBeLessThan(144);
        await touch(session, "touchMove", x + 10, y);
        await touch(session, "touchEnd");
        await expect(card).toBeVisible();

        await touch(session, "touchStart", x, y);
        await touch(session, "touchMove", x + 20, y + 30);
        await touch(session, "touchMove", x + 160, y + 40);
        await expect(card).not.toHaveAttribute("data-swipe");
        await touch(session, "touchEnd");
        await expect(card).toBeVisible();
      });
    });
  }
}

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
] as const) {
  test(`thresholds wait for the whole number at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await openApp(page);
    const toolbar = page.getByTestId("explore-toolbar");
    await expect(page.getByTestId("explore-mobile-bar")).toHaveCount(0);
    await toolbar.getByRole("button", { name: "門檻" }).click();
    const [, people, stars] = await toolbar.getByRole("spinbutton").all();
    for (const [field, text] of [[people!, "15"], [stars!, "800"]] as const) {
      const old = await field.inputValue();
      await field.fill("");
      await field.pressSequentially(text);
      await expect(field).toHaveValue(text);
      await field.press("Escape");
      await expect(field).toHaveValue(old);
      await field.fill("");
      await field.pressSequentially(text);
      await field.press("Enter");
      await expect(field).toHaveValue(text);
    }
    await page.screenshot({ path: info.outputPath("explore-wide.png") });
  });
}

/**
 * What a finger gets, asked of the page itself and not of the browser's guess at the nearest
 * control: a name answers 21px to every side of its middle, and no neighbour loses a corner to it.
 */
const FINGER = [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]] as const;

/** What reacts to a tap; the title and the summary of a row do the same thing. */
const PRESSABLE = 'button, a[href], select, input, [role="button"], [data-row-summary]';

/**
 * Every control in `scope` is a real box of 44x44px that answers in its middle, 21px to each side
 * and near its corners, and no two of the boxes overlap. The title of a row is only 22px high and
 * is checked by itself; the summary is as high as its text, and only has to stay clear.
 */
async function targetFaults(page: Page, scope: string): Promise<string[]> {
  return page.evaluate(
    async ({ scope, pressable, finger }) => {
      const faults: string[] = [];
      const roots = [...document.querySelectorAll<HTMLElement>(scope)].slice(0, 8);
      if (roots.length === 0) return [`nothing matches ${scope}`];
      for (const root of roots) {
        root.scrollIntoView({ block: "center", behavior: "instant" });
        await new Promise((done) => requestAnimationFrame(done));
        const found = [...root.querySelectorAll<HTMLElement>(pressable)]
          .filter((el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0)
          .map((el) => ({
            el,
            box: el.getBoundingClientRect(),
            name: (el.getAttribute("aria-label") ?? el.title ?? "").slice(0, 40) || (el.textContent ?? "").slice(0, 30),
          }));
        for (const [at, { el, box, name }] of found.entries()) {
          for (const other of found.slice(at + 1)) {
            const x = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
            const y = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
            if (x > 0.5 && y > 0.5) faults.push(`${name} and ${other.name} overlap by ${x.toFixed(1)}x${y.toFixed(1)}`);
          }
          if (el.matches("[data-row-open], [data-row-summary]")) continue;
          if (box.width < 43.99 || box.height < 43.99) faults.push(`${name} is ${box.width.toFixed(1)}x${box.height.toFixed(1)}`);
          const cx = box.left + box.width / 2;
          const cy = box.top + box.height / 2;
          const points = [
            ...finger.map(([dx, dy]) => [cx + dx, cy + dy] as const),
            ...[box.left + 4, box.right - 4].flatMap((x) => [box.top + 3, box.bottom - 3].map((y) => [x, y] as const)),
          ];
          for (const [x, y] of points) {
            // The strip of tabs scrolls: what is out of sight there is no target yet.
            if (x < 0 || x > innerWidth) continue;
            if (!el.contains(document.elementFromPoint(x, y))) faults.push(`${name} does not answer at ${(x - cx).toFixed(0)},${(y - cy).toFixed(0)}`);
          }
        }
      }
      return faults;
    },
    { scope, pressable: PRESSABLE, finger: FINGER },
  );
}

for (const [width, height, colorScheme] of [
  [390, 844, "light"],
  [412, 915, "dark"],
  [740, 390, "light"],
  [844, 390, "dark"],
] as const) {
  for (const locale of LOCALES) {
    test.describe(`${width}x${height} ${locale} fingers on the list`, () => {
      test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme, locale });

      test("every name is a whole target and takes nothing from its neighbours", async ({ page }) => {
        await page.goto("/");
        for (const density of ["comfortable", "compact"]) {
          await page.evaluate((value) => localStorage.setItem("asterism:list-density", value), density);
          await page.reload();
          await expect(page.locator(`ul[data-density="${density}"] > [data-testid="repo-row"]`).first()).toBeVisible();
          await page.evaluate(() => document.fonts.ready);
          const { faults, narrow } = await page.evaluate(async (finger) => {
            const faults: string[] = [];
            let narrow = 0;
            const owns = (el: Element, x: number, y: number) => el.contains(document.elementFromPoint(x, y));
            const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="repo-row"]')].slice(0, 8);
            for (const row of rows) {
              row.scrollIntoView({ block: "center", behavior: "instant" });
              await new Promise((done) => requestAnimationFrame(done));
              const name = row.querySelector<HTMLElement>("[data-row-open]")!;
              if (name.getBoundingClientRect().width < 44) narrow++;
              // These stand alone or beside the name; each has a whole target of its own.
              for (const el of [name, ...row.querySelectorAll<HTMLElement>('[data-testid="row-checkbox"]')]) {
                const { left, top, width, height } = el.getBoundingClientRect();
                for (const [dx, dy] of finger) {
                  if (!owns(el, left + width / 2 + dx, top + height / 2 + dy)) {
                    faults.push(`${row.dataset.repo}: ${el.getAttribute("aria-label") ?? "name"} at ${dx},${dy}`);
                  }
                }
              }
            }
            return { faults, narrow };
          }, FINGER);
          expect.soft(faults, density).toEqual([]);
          expect.soft(await targetFaults(page, '[data-testid="repo-row"]'), `${density} rows`).toEqual([]);
          expect(narrow, "a name narrower than a finger is among them").toBeGreaterThan(0);
        }
      });
    });
  }

  for (const locale of LOCALES) {
    test.describe(`${width}x${height} ${locale} fingers around the list`, () => {
      // Boxes are read right after taps, and a pressed key shrinks for a moment.
      test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme, locale, reducedMotion: "reduce" });

      test("filters, notice and curators are whole targets side by side", async ({ page }) => {
        await page.goto("/");
        await expect(page.getByTestId("repo-row").first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        expect.soft(await targetFaults(page, '[data-testid="explore-demo-banner"]'), "notice").toEqual([]);
        await page.locator("main").evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
        if (width >= 768) {
          expect.soft(await targetFaults(page, ".explore-chrome"), "header").toEqual([]);
          // Beside the rail the filters take two rows, not three.
          const rows = await page.getByTestId("explore-toolbar").evaluate(
            (el) => new Set([...el.querySelectorAll("button, select, input")].map((c) => Math.round(c.getBoundingClientRect().bottom))).size,
          );
          expect.soft(rows, "rows of filters").toBe(2);
          await page.getByRole("button", { name: /門檻|阈值|Thresholds|しきい値|기준/ }).tap();
          await expect(page.getByTestId("explore-toolbar").getByRole("spinbutton")).toHaveCount(3);
          expect.soft(await targetFaults(page, '[data-testid="explore-toolbar"]'), "filters").toEqual([]);
          await page.getByRole("tab").last().tap();
          await expect(page.getByTestId("explore-toolbar").getByRole("spinbutton")).toHaveCount(0);
          expect.soft(await targetFaults(page, '[data-testid="explore-toolbar"]'), "filters of trending").toEqual([]);
          await page.getByRole("tab").first().tap();
        }
        await page.locator("[data-row-open]").first().tap();
        await expect(page.getByTestId("drawer-starred-by")).toBeVisible();
        expect.soft(await targetFaults(page, '[data-testid="drawer-starred-by"]'), "curators").toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "sideways").toBeLessThanOrEqual(0);
      });
    });
  }

  test.describe(`${width}x${height} taps`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme, locale: "en" });

    test("a finger near the edge of a control reaches that control", async ({ page }) => {
      await page.goto("/");
      const row = page.getByTestId("repo-row").first();
      const card = page.getByTestId("curator-card");
      const drawer = page.getByTestId("triage-drawer");
      /** Taps 21px above and below the middle. */
      const edges = async (target: Locator, check: () => Promise<void>) => {
        for (const dy of [-21, 21]) {
          // A row keeps clear of what sticks to the top; the middle of a low screen does not.
          await target.evaluate((el) => (el.closest("li") ?? el).scrollIntoView({ block: "center", behavior: "instant" }));
          const box = (await target.boundingBox())!;
          await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2 + dy);
          await check();
        }
      };
      const closeCard = async () => {
        await expect(card).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(card).toHaveCount(0);
      };
      await expect(row).toBeVisible();
      if (width >= 768) {
        await edges(row.locator('[aria-haspopup="dialog"]'), closeCard);
        await expect(drawer).toHaveCount(0);
        // The count beside the name says the same as the pictures and is no control under a finger.
        await row.getByText("2 starred").first().tap();
        await expect(card).toHaveCount(0);
        await expect(drawer).toHaveCount(0);

        const [week, month] = ["7d", "30d"].map((name) => page.getByRole("button", { name, exact: true }));
        for (const [preset, dy] of [[week!, -21], [month!, 21]] as const) {
          const box = (await preset.boundingBox())!;
          await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2 + dy);
          await expect(preset).toHaveAttribute("aria-pressed", "true");
        }
        await page.getByRole("button", { name: "90d", exact: true }).tap();
        const compact = page.getByRole("radio", { name: "Compact" });
        const at = (await compact.boundingBox())!;
        await page.touchscreen.tap(at.x + 2, at.y + at.height / 2);
        await expect(page.locator('ul[data-density="compact"]')).toBeVisible();
      }
      await row.locator("[data-row-open]").tap();
      await expect(drawer).toBeVisible();
      const people = drawer.getByTestId("drawer-starred-by").locator('[aria-haspopup="dialog"]');
      await expect(people).toHaveCount(2);
      for (const person of await people.all()) await edges(person, closeCard);
      await expect(drawer).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);

      const connect = page.getByTestId("explore-demo-connect");
      await edges(connect, async () => {
        await expect(page.locator(".settings-view")).toBeVisible();
        await page.getByTestId(width >= 768 ? "nav-explore" : "nav-explore-mobile").tap();
        await expect(row).toBeVisible();
      });
    });

    test("a finger beside a short name opens it, and only it", async ({ page }) => {
      await page.goto("/");
      const row = page.getByTestId("repo-row").first();
      const repo = (await row.getAttribute("data-repo"))!;
      await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      const name = (await row.locator("[data-row-open]").boundingBox())!;
      expect(name.width).toBeLessThan(44);
      const drawer = page.getByTestId("triage-drawer");
      for (const [dx, dy] of FINGER) {
        await page.touchscreen.tap(name.x + name.width / 2 + dx, name.y + name.height / 2 + dy);
        await expect(drawer, `${dx},${dy}`).toHaveAttribute("data-repo", repo);
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
      }
      await expect(page.locator('[data-testid="row-checkbox"][aria-checked="true"]')).toHaveCount(0);
      await row.getByRole("button", { name: `Save: ${repo}` }).tap();
      await expect(page.locator(`[data-testid="repo-row"][data-repo="${repo}"]`)).toHaveCount(0);
      await expect(drawer).toHaveCount(0);
    });
  });
}

for (const width of [390, 412]) {
  test.describe(`${width}px density`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });

    test("both densities are 44px high in the sheet", async ({ page }) => {
      await openApp(page);
      const choices = page.getByTestId("explore-more-sheet").getByRole("radio");
      await expect(choices).toHaveCount(2);
      for (const choice of await choices.all()) {
        expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });
  });
}

const SELECT_SEVERAL = /選取多個|选择多个|Select several|複数選択|여러 개 선택/;

/** Gives every row a name of this text, as short or as long as GitHub allows. */
const renameRows = (page: Page, text: string) =>
  page.evaluate((name) => {
    for (const title of document.querySelectorAll<HTMLElement>("[data-row-open]")) {
      const parts = title.querySelectorAll<HTMLElement>("span span");
      if (parts.length === 2) {
        parts[0]!.textContent = "a/";
        parts[1]!.textContent = name;
      } else (title.querySelector("span") ?? title).textContent = name;
    }
  }, text);

for (const [width, height, locale] of [
  [768, 1024, "ko"],
  [844, 390, "en"],
  [1023, 768, "ja"],
  [1024, 768, "zh-TW"],
  [1180, 820, "zh-CN"],
] as const) {
  test.describe(`${width}px names of any length`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, locale, reducedMotion: "reduce" });

    for (const density of ["comfortable", "compact"] as const) {
      test(`one letter or a hundred: the name and its neighbours stay apart (${density})`, async ({ page }) => {
        await page.addInitScript((value) => localStorage.setItem("asterism:list-density", value), density);
        await page.goto("/");
        await expect(page.locator(`ul[data-density="${density}"] > [data-testid="repo-row"]`).first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        for (const text of ["i", "W", "a-name-as-long-as-github-allows-".repeat(3)]) {
          await renameRows(page, text);
          const faults = await page.evaluate(async (finger) => {
            const found: string[] = [];
            for (const row of [...document.querySelectorAll<HTMLElement>('[data-testid="repo-row"]')].slice(0, 6)) {
              row.scrollIntoView({ block: "center", behavior: "instant" });
              await new Promise((done) => requestAnimationFrame(done));
              const name = row.querySelector<HTMLElement>("[data-row-open]")!;
              const box = name.getBoundingClientRect();
              for (const [dx, dy] of finger) {
                const hit = document.elementFromPoint(box.left + box.width / 2 + dx, box.top + box.height / 2 + dy);
                if (!name.contains(hit)) {
                  found.push(`${row.dataset.repo} ${dx},${dy}: ${hit?.closest("button")?.getAttribute("aria-label") ?? hit?.tagName}`);
                }
              }
            }
            return found;
          }, FINGER);
          expect.soft(faults, text.slice(0, 8)).toEqual([]);
          expect.soft(await targetFaults(page, '[data-testid="repo-row"]'), text.slice(0, 8)).toEqual([]);
        }

        await renameRows(page, "i");
        const drawer = page.getByTestId("triage-drawer");
        const ticked = page.locator('[data-testid="row-checkbox"][aria-checked="true"]');
        const rows = page.getByTestId("repo-row");
        const count = await rows.count();
        for (const row of [rows.first(), page.locator('[data-testid="repo-row"]:not([data-lead])').first()]) {
          const repo = (await row.getAttribute("data-repo"))!;
          for (const [dx, dy] of FINGER) {
            await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
            const name = (await row.locator("[data-row-open]").boundingBox())!;
            await page.touchscreen.tap(name.x + name.width / 2 + dx, name.y + name.height / 2 + dy);
            await expect(drawer, `${dx},${dy}`).toHaveAttribute("data-repo", repo);
            await page.keyboard.press("Escape");
            await expect(drawer).toHaveCount(0);
            await expect(ticked, `${dx},${dy}`).toHaveCount(0);
          }
          // The box beside it still ticks this row, up to the edge that faces the name.
          const box = row.getByTestId("row-checkbox");
          const at = (await box.boundingBox())!;
          await page.touchscreen.tap(at.x + at.width - 2, at.y + at.height / 2);
          await expect(box).toHaveAttribute("aria-checked", "true");
          await expect(ticked).toHaveCount(1);
          await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
          await expect(ticked).toHaveCount(0);
          await expect(drawer).toHaveCount(0);
        }
        await expect(rows).toHaveCount(count);
      });
    }
  });
}

// Every size is measured in every language, and really tapped in one of them.
for (const [width, height, tapped] of [
  [390, 844, "en"],
  [412, 915, "ja"],
  [740, 390, "ko"],
  [767, 1024, "zh-TW"],
  [768, 1024, "zh-CN"],
] as const) {
  for (const locale of LOCALES) {
    test.describe(`${width}px ${locale} selecting beside a name of one letter`, () => {
      test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, locale, reducedMotion: "reduce" });

      for (const density of ["comfortable", "compact"] as const) {
        test(`the name opens the project, the box selects it, and neither does the other's work (${density})`, async ({ page }) => {
          const phone = width < 768;
          const rows = page.getByTestId("repo-row");
          const drawer = page.getByTestId("triage-drawer");
          const ticked = page.locator('[data-testid="row-checkbox"][aria-checked="true"]');
          const list = page.locator("ul[data-batch]").first();
          const lead = rows.first();
          const plain = page.locator('[data-testid="repo-row"]:not([data-lead])').first();
          const center = (row: Locator) =>
            row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));

          /** Both controls of the first rows: 44px of their own around the middle, and no more. */
          const faults = () =>
            page.evaluate(async (finger) => {
              const found: string[] = [];
              for (const row of [...document.querySelectorAll<HTMLElement>('[data-testid="repo-row"]')].slice(0, 6)) {
                row.scrollIntoView({ block: "center", behavior: "instant" });
                await new Promise((done) => requestAnimationFrame(done));
                const name = row.querySelector<HTMLElement>("[data-row-open]")!;
                const box = row.querySelector<HTMLElement>('[data-testid="row-checkbox"]');
                for (const el of box ? [name, box] : [name]) {
                  const { left, top, width, height } = el.getBoundingClientRect();
                  for (const [dx, dy] of finger) {
                    const hit = document.elementFromPoint(left + width / 2 + dx, top + height / 2 + dy);
                    if (!el.contains(hit)) found.push(`${row.dataset.repo} ${el === box ? "box" : "name"} at ${dx},${dy}`);
                  }
                }
                if (!box) continue;
                const tick = box.getBoundingClientRect();
                if (tick.width < 43.99 || tick.height < 43.99) found.push(`${row.dataset.repo} box ${tick.width}x${tick.height}`);
                const title = name.getBoundingClientRect();
                const reach = getComputedStyle(name, "::before");
                const start = title.left + title.width / 2 - parseFloat(reach.width) / 2;
                if (parseFloat(reach.width) < 44 || parseFloat(reach.height) < 44) found.push(`${row.dataset.repo} name is too small`);
                if (start < tick.right - 0.01) found.push(`${row.dataset.repo} overlap ${(tick.right - start).toFixed(1)}px`);
              }
              return found;
            }, FINGER);

          /** Taps the name in the middle and to its four sides: always this project, never a tick. */
          const opensOnly = async (row: Locator, count: number) => {
            const repo = (await row.getAttribute("data-repo"))!;
            for (const [dx, dy] of FINGER) {
              await center(row);
              const name = (await row.locator("[data-row-open]").boundingBox())!;
              await page.touchscreen.tap(name.x + name.width / 2 + dx, name.y + name.height / 2 + dy);
              await expect(drawer, `${dx},${dy}`).toHaveAttribute("data-repo", repo);
              await page.keyboard.press("Escape");
              await expect(drawer).toHaveCount(0);
              await expect(ticked, `${dx},${dy}`).toHaveCount(count);
            }
          };
          /** Taps the box in the middle and to its four sides: always a tick, never a project. */
          const selectsOnly = async (row: Locator, count: number) => {
            const box = row.getByTestId("row-checkbox");
            let on = (await box.getAttribute("aria-checked")) === "true";
            for (const [dx, dy] of [...FINGER, FINGER[0]]) {
              await center(row);
              const at = (await box.boundingBox())!;
              await page.touchscreen.tap(at.x + at.width / 2 + dx, at.y + at.height / 2 + dy);
              on = !on;
              await expect(box, `${dx},${dy}`).toHaveAttribute("aria-checked", String(on));
              await expect(ticked).toHaveCount(count + (on ? 1 : 0));
              await expect(drawer).toHaveCount(0);
            }
          };

          await page.addInitScript((value) => localStorage.setItem("asterism:list-density", value), density);
          await page.goto("/");
          await expect(page.locator(`ul[data-density="${density}"] > [data-testid="repo-row"]`).first()).toBeVisible();
          await page.evaluate(() => document.fonts.ready);
          await renameRows(page, "i");
          await expect(list).toHaveAttribute("data-batch", "false");
          expect.soft(await faults(), "not selecting").toEqual([]);
          if (locale === tapped) await opensOnly(lead, 0);

          // A phone asks for the selection in its sheet; a wide row always has its box.
          if (phone) {
            await page.getByTestId("explore-more-button").tap();
            await page.getByRole("button", { name: SELECT_SEVERAL }).tap();
            await expect(page.getByTestId("explore-more-sheet")).toHaveCount(0);
          } else {
            await center(rows.nth(1));
            await rows.nth(1).getByTestId("row-checkbox").tap();
          }
          await expect(list).toHaveAttribute("data-batch", "true");
          const picked = phone ? 0 : 1;
          await expect(ticked).toHaveCount(picked);
          expect.soft(await faults(), "selecting").toEqual([]);
          for (const row of locale === tapped ? [lead, plain] : []) {
            await opensOnly(row, picked);
            await selectsOnly(row, picked);
          }

          // With one more selected the names still only open, and the list goes back to what it was.
          await center(lead);
          await lead.getByTestId("row-checkbox").tap();
          await expect(ticked).toHaveCount(picked + 1);
          if (locale === tapped) await opensOnly(lead, picked + 1);
          await page.getByTestId("batch-action-bar").getByRole("button").last().tap();
          await expect(list).toHaveAttribute("data-batch", "false");
          expect.soft(await faults(), "after selecting").toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "sideways").toBeLessThanOrEqual(0);
        });
      }
    });
  }
}

for (const device of Object.keys(MIXED_INPUT) as MixedInput[]) {
  for (const width of [1024, 1100, 1199]) {
    for (const density of ["comfortable", "compact"] as const) {
      test(`${device} at ${width}px: a summary opens its project and nothing else (${density})`, async ({
        playwright,
        baseURL,
      }) => {
        const { browser, page, opened, tap } = await openMixed(playwright, device, { baseURL: baseURL!, width });
        try {
          await page.addInitScript((value) => localStorage.setItem("asterism:list-density", value), density);
          await page.goto("/");
          const rows = page.getByTestId("repo-row");
          await expect(page.locator(`ul[data-density="${density}"] > [data-testid="repo-row"]`).first()).toBeVisible();
          expect(
            await page.evaluate(() =>
              ["(hover: hover)", "(any-pointer: coarse)", "(any-pointer: fine)"].map((query) => matchMedia(query).matches),
            ),
          ).toEqual([true, true, true]);
          const count = await rows.count();
          const drawer = page.getByTestId("triage-drawer");
          const center = (row: Locator) =>
            row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          for (const at of [1, 4]) {
            const row = rows.nth(at);
            const repo = (await row.getAttribute("data-repo"))!;
            const summary = row.locator("[data-row-summary]");
            for (const share of [0.05, 0.5, 0.7, 0.8, 0.9, 0.97]) {
              // The mouse selects another row and leaves: this one shows no actions of its own.
              await center(rows.first());
              const first = (await rows.first().boundingBox())!;
              await page.mouse.move(first.x + 200, first.y + 20);
              await page.mouse.move(first.x + 210, first.y + 22);
              await page.mouse.move(5, 5);
              await expect(row).toHaveAttribute("data-selected", "false");
              await center(row);
              const box = (await summary.boundingBox())!;
              const [x, y] = [box.x + box.width * share, box.y + box.height - 8];
              const hit = await summary.evaluate((el, [px, py]) => {
                const target = document.elementFromPoint(px!, py!);
                return el.contains(target) ? "summary" : target?.closest("a, button")?.getAttribute("aria-label");
              }, [x, y]);
              expect.soft(hit, `${repo} at ${share}`).toBe("summary");
              await tap(x, y);
              await expect(drawer, `${repo} at ${share}`).toHaveAttribute("data-repo", repo);
              await page.keyboard.press("Escape");
              await expect(drawer).toHaveCount(0);
            }
          }
          if (device === "a laptop with a touch screen") {
            // Actions that wait for the mouse: a tap on one that does not show only brings it up.
            const row = rows.nth(3);
            await center(row);
            const actions = row.locator(".row-secondary-actions").locator("a, button");
            expect(await actions.count()).toBeGreaterThan(2);
            for (const action of await actions.all()) {
              await rows.first().hover();
              await page.mouse.move(5, 5);
              await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
              await center(row);
              await expect(row).toHaveAttribute("data-selected", "false");
              await expect(action).toHaveCSS("opacity", "0");
              const box = (await action.boundingBox())!;
              await tap(box.x + box.width / 2, box.y + box.height / 2);
              await expect(action).toHaveCSS("opacity", "1");
              await expect(row.locator('.row-secondary-actions [aria-expanded="true"]')).toHaveCount(0);
              await expect(drawer).toHaveCount(0);
            }
          }
          // Time for a page that should not open to do so.
          await page.waitForTimeout(500);
          expect(opened).toEqual([]);
          await expect(rows).toHaveCount(count);
          await expect(page.locator('[data-testid="row-checkbox"][aria-checked="true"]')).toHaveCount(0);

          // The key itself works with a finger (where it always shows), the mouse and the keyboard.
          const row = rows.nth(4);
          const repo = (await row.getAttribute("data-repo"))!;
          const link = row.locator('a[href^="https://github.com/"]').first();
          await center(row);
          let expected = 0;
          const opens = async () => {
            expected += 1;
            await expect.poll(() => opened).toEqual(Array(expected).fill(`https://github.com/${repo}`));
            await page.bringToFront();
            await expect(drawer).toHaveCount(0);
          };
          if (device === "a tablet with a mouse") {
            await expect(link).toHaveCSS("opacity", "1");
            const box = (await link.boundingBox())!;
            await tap(box.x + box.width / 2, box.y + box.height / 2);
            await opens();
          }
          if (device === "a laptop with a touch screen") {
            // The first tap shows it, the second one opens the page.
            const box = (await link.boundingBox())!;
            await tap(box.x + box.width / 2, box.y + box.height / 2);
            await expect(link).toHaveCSS("opacity", "1");
            await tap(box.x + box.width / 2, box.y + box.height / 2);
            await opens();
          }
          await row.hover();
          await expect(link).toHaveCSS("opacity", "1");
          await link.click();
          await opens();
          await link.press("Enter");
          await opens();
          // The mouse still finds the other actions on the row it is over.
          await row.hover();
          await row.getByRole("button", { name: `Skip: ${repo}` }).click();
          await expect(page.locator(`[data-testid="repo-row"][data-repo="${repo}"]`)).toHaveCount(0);
        } finally {
          await browser.close();
        }
      });
    }
  }
}
