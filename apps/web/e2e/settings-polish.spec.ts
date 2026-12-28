import { expect, test, type Page } from "@playwright/test";
import { checkPhoneSettingsCopy, checkPhoneSettingsTargets } from "./settings-phone-checks";

/**
 * Settings polish, measured on the rendered page: one title per section, an index that stays in
 * reach and jumps cleanly, a search that finds a setting and opens what is folded over it, calm
 * disclosure reports, visible focus rings, 44px touch targets and every locale fitting 390px.
 * Fully offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

const FINDER_LABEL: Record<string, string> = {
  "zh-TW": "尋找設定項目",
  "zh-CN": "查找设置项",
  en: "Find a setting",
  ja: "設定項目を検索",
  ko: "설정 항목 찾기",
};

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

/** Offline guard; the dev server's local bridge is stubbed, as it depends on the machine. */
test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const { hostname, pathname } = new URL(url);
    if (LOCAL_HOSTS.includes(hostname)) {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      if (!pathname.startsWith("/api/local/")) return route.continue();
    } else if (route.request().method() === "GET" && AVATAR_URL.test(url)) {
      return route.abort();
    }
    blockedExternal.push(url);
    return route.abort();
  });
});

test.afterEach(() => {
  expect(blockedExternal, "external requests must stay at zero").toEqual([]);
  expect(pageErrors, "the page must not throw").toEqual([]);
});

async function openSettings(page: Page, { theme = "light" } = {}): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-settings-mobile" : "nav-settings").click();
  if (phone) {
    await expect(page.getByTestId("settings-mobile-root")).toBeVisible();
    await expect(page.locator(".settings-anchor:visible")).toHaveCount(0);
  } else {
    await expect(page.locator(".settings-anchor").first()).toBeVisible();
    await expect(page.getByTestId("appearance-studio")).toBeVisible();
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

/** The page, its scroll area and every block of the settings view stay inside the screen width. */
async function expectNoSidewaysScroll(page: Page, where: string): Promise<void> {
  const report = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const main = document.querySelector("main")!;
    const blocks = [
      ...document.querySelectorAll<HTMLElement>(
        ".settings-view .settings-sections *:not(.sr-only), .settings-view .settings-chrome *:not(.sr-only)",
      ),
    ]
      .filter((el) => {
        if (el.closest(".settings-finder-panel")) return false;
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.right > width + 0.5;
      })
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 100));
    return {
      page: document.documentElement.scrollWidth - width,
      main: main.scrollWidth - main.clientWidth,
      blocks: blocks.slice(0, 5),
    };
  });
  expect(report, where).toEqual({ page: 0, main: 0, blocks: [] });
}

const mainScroll = (page: Page) =>
  page.locator("main").evaluate((main) => main.scrollTop);

const scrollMain = (page: Page, top: number) =>
  page.locator("main").evaluate((main, value) => main.scrollTo({ top: value }), top);

for (const device of [
  { name: "1440px", viewport: { width: 1440, height: 900 }, touch: false },
  { name: "390px", viewport: { width: 390, height: 844 }, touch: true },
]) {
  test.describe(device.name, () => {
    test.use({ viewport: device.viewport, hasTouch: device.touch, isMobile: device.touch });

    for (const theme of ["light", "dark"]) {
      test(`sections have one title each and fit the screen (${theme})`, async ({ page }) => {
        await openSettings(page, { theme });
        if (device.touch) {
          await page.getByTestId("settings-mobile-general").click();
          await expect(page.getByTestId("appearance-studio")).toBeVisible();
        }
        await expectNoSidewaysScroll(page, "at rest");

        const anchors = page.locator(".settings-anchor");
        expect(await anchors.count()).toBe(7);
        for (let i = 0; i < (await anchors.count()); i += 1) {
          const anchor = anchors.nth(i);
          const outline = await anchor.evaluate((root) => {
            const headings = [...root.querySelectorAll<HTMLElement>("h1, h2, h3, h4")];
            return {
              first: headings[0]?.tagName ?? null,
              extraH2: headings.slice(1).filter((el) => el.tagName === "H2").length,
              title: headings[0]?.textContent?.trim() ?? "",
              topHeadings: headings.filter((el) => el.tagName === "H2" || el.tagName === "H3").length,
            };
          });
          expect(outline.first, "a section opens with an H2").toBe("H2");
          expect(outline.extraH2, "a section has one H2").toBe(0);
          expect(outline.title, "a section title is not empty").not.toBe("");
          expect(outline.topHeadings, "heading levels do not skip").toBeGreaterThan(0);
        }

        // The further groups inside a section are H3 titles over a shared card.
        const groups = await page.locator(".settings-group").evaluateAll((nodes) =>
          nodes.map((node) => {
            const headings = [...node.querySelectorAll<HTMLElement>("h2, h3, h4")];
            const first = headings[0];
            const card = node.querySelector(":scope > .card-surface");
            return { tag: first?.tagName ?? null, card: card !== null };
          }),
        );
        expect(groups.length).toBeGreaterThan(8);
        for (const group of groups) {
          expect(["H2", "H3"]).toContain(group.tag);
          expect(group.card, "a group sits in a card").toBe(true);
        }

        // The title line keeps the search field next to the page name.
        const finder = page.getByTestId("settings-finder-input");
        await expect(finder).toBeVisible();
        await expect(finder).toHaveAttribute("placeholder", FINDER_LABEL["zh-TW"]);
        await expectNoSidewaysScroll(page, "after reading every section");
      });

      if (!device.touch) test(`the index stays in reach and jumps to a section (${theme})`, async ({ page }) => {
        await openSettings(page, { theme });
        const nav = page.getByTestId("settings-nav");
        await expect(nav.getByRole("link")).toHaveCount(7);
        const before = (await nav.boundingBox())!;
        const mainTop = (await page.locator("main").boundingBox())!.y;
        const first = (await page.locator(".settings-anchor").first().boundingBox())!;
        expect(first.x - (before.x + before.width)).toBeGreaterThan(20);

        await scrollMain(page, 900);
        await expect.poll(() => mainScroll(page)).toBeGreaterThan(500);
        const stuck = (await nav.boundingBox())!;
        expect(Math.abs(stuck.y - before.y)).toBeLessThanOrEqual(1);
        await expect(nav).toBeInViewport({ ratio: 1 });
        await expectNoSidewaysScroll(page, "scrolled");

        const rules = nav.getByTestId("settings-nav-rules");
        await rules.click();
        await expect(rules).toHaveAttribute("aria-current", "location");
        const anchor = page.locator("#settings-section-rules");
        await expect(anchor).toBeFocused();
        const clearOf = mainTop + 56;
        await expect
          .poll(async () => {
            const box = (await anchor.boundingBox())!;
            return box.y >= clearOf - 0.5 && box.y <= clearOf + 40;
          })
          .toBe(true);
        // The section and its controls are clear of the pinned row and the header.
        const firstHeading = anchor.locator("h2").first();
        await expect(firstHeading).toBeInViewport({ ratio: 1 });
        await expectNoSidewaysScroll(page, "after jumping to rules");

        // The first section starts at the top of the page, title included.
        await nav.getByTestId("settings-nav-general").click();
        await expect(nav.getByTestId("settings-nav-general")).toHaveAttribute("aria-current", "location");
        await expect.poll(() => mainScroll(page)).toBeLessThanOrEqual(1);
        await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
        await expectNoSidewaysScroll(page, "after jumping to general");
      });

      test(`search finds a setting, opens its fold and marks it (${theme})`, async ({ page }) => {
        await openSettings(page, { theme });
        await page.keyboard.press("/");
        const finder = page.getByTestId("settings-finder-input");
        await expect(finder).toBeFocused();
        await expect(finder).toHaveAttribute("aria-expanded", "false");

        await finder.fill("GitHub");
        const listbox = page.getByRole("listbox", { name: "符合的設定項目" });
        await expect(listbox).toBeVisible();
        const options = page.getByTestId("settings-finder-option");
        const count = await options.count();
        expect(count).toBeGreaterThan(1);
        await expect(finder).toHaveAttribute("aria-expanded", "true");
        await expect(finder).toHaveAttribute("aria-controls", await listbox.getAttribute("id") ?? "");
        await expect(page.getByTestId("settings-finder").getByRole("status")).toContainText(`${count}`);

        // A list that opens under a resting pointer does not choose a row, the arrow keys do.
        await expect(options.first()).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("ArrowDown");
        await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
        const chosen = (await options.nth(1).locator(".settings-finder-label").textContent())!.trim();
        await page.keyboard.press("Enter");

        // The found row takes the focus and shows where it is.
        await expect(listbox).toHaveCount(0);
        await expect
          .poll(() =>
            page.evaluate(() => {
              const el = document.activeElement as HTMLElement | null;
              return Boolean(el?.closest("[data-setting]")) && el?.dataset.setting !== undefined;
            }),
          )
          .toBe(true);
        // Give a smooth scroll the moment it needs, then read the mark where it rests.
        await expect
          .poll(() =>
            page.evaluate(() => {
              const box = (document.activeElement as HTMLElement).getBoundingClientRect();
              return box.top >= 0 && box.top <= innerHeight - 48;
            }),
          )
          .toBe(true);
        const marked = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          const style = getComputedStyle(el);
          return {
            text: el.querySelector("[data-setting-label]")?.textContent?.trim() ?? "",
            outline: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2,
            background: style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent",
          };
        });
        expect(marked.text).toBe(chosen);
        expect(marked.outline, "the found row has a focus ring").toBe(true);
        expect(marked.background, "the found row keeps a wash until focus moves on").toBe(true);

        // Moving on to its control lets the mark go.
        await page.keyboard.press("Tab");
        await expect
          .poll(() =>
            page.evaluate(() => document.querySelectorAll<HTMLElement>("[data-setting][tabindex]").length),
          )
          .toBe(0);

        // No match says so, and Escape clears before it leaves the field.
        await finder.fill("zzz-no-such-setting");
        await expect(page.getByTestId("settings-finder-none")).toBeVisible();
        await expect(page.getByRole("listbox")).toHaveCount(0);
        await expect(finder).toHaveAttribute("aria-expanded", "false");
        await page.keyboard.press("Escape");
        await expect(finder).toHaveValue("");
        await expect(finder).toBeFocused();
        await finder.fill("Token");
        await expect(page.getByTestId("settings-finder-clear")).toBeVisible();
        await page.getByTestId("settings-finder-clear").click();
        await expect(finder).toHaveValue("");
        await expect(finder).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(finder).not.toBeFocused();
        await expectNoSidewaysScroll(page, "after searching");
      });

      test(`a folded report opens once, fits, and closes again (${theme})`, async ({ page }) => {
        await openSettings(page, { theme });
        if (device.touch) await page.getByTestId("settings-mobile-data").click();
        const section = page.getByTestId("privacy-footprint-section");
        await section.scrollIntoViewIfNeeded();
        const toggle = page.getByTestId("privacy-footprint-toggle");
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(toggle).toHaveAccessibleName(/本機資料與隱私/);
        await expect(section.getByTestId("privacy-footprint-panel")).toHaveCount(0);

        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        // The space is kept while the report loads, then the figures take it.
        const panel = section.getByTestId("privacy-footprint-panel");
        await expect(panel).toBeVisible();
        await expect(panel).toHaveAttribute("data-reason", "measured");
        expect((await section.boundingBox())!.height).toBeGreaterThan(300);
        await expectNoSidewaysScroll(page, "with the privacy report open");

        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(panel).toHaveCount(0);
        await expect(toggle).toBeFocused();
        await expectNoSidewaysScroll(page, "after closing the report");
      });
    }
  });
}

test.describe("1440px keyboard", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("every stop shows where the keyboard is", async ({ page }) => {
    await openSettings(page);
    await page.keyboard.press("/");
    const seen: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || !el.closest(".settings-view")) return null;
        const style = getComputedStyle(el.matches(".settings-switch") ? el.nextElementSibling! : el);
        const ring =
          el.matches(".settings-switch")
            ? style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2
            : el.classList.contains("field-input")
              ? style.boxShadow !== "none" && style.boxShadow !== ""
              : style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2;
        const box = el.getBoundingClientRect();
        return {
          name: el.dataset.testid ?? el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 24) ?? "",
          ring,
          inView: box.width > 0 && box.bottom > 0 && box.top < innerHeight,
        };
      });
      if (!stop) break;
      expect(stop.ring, `focus ring on ${stop.name}`).toBe(true);
      expect(stop.inView, `focus is on screen at ${stop.name}`).toBe(true);
      seen.push(stop.name);
    }
    expect(seen.length, "the keyboard travels through the page").toBeGreaterThan(12);
  });
});

test.describe("390px touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

  test("a finger finds 44px on every control of the page", async ({ page }) => {
    await openSettings(page);
    await checkPhoneSettingsTargets(page);
    await expectNoSidewaysScroll(page, "after visiting all seven sections");
  });

  test("finding the demo snapshot focuses the reset row and leaves the action available", async ({ page }) => {
    await openSettings(page);
    const finder = page.getByTestId("settings-finder-input");
    await finder.fill("範例");
    const option = page.getByRole("option", { name: /重設本機資料為範例快照/ });
    await option.tap();

    const data = page.locator('.settings-anchor[data-section="data"]');
    const reset = data.locator("div[data-setting]").filter({
      has: page.getByText("重設本機資料為範例快照", { exact: true }),
    });
    const restore = reset.getByRole("button", { name: "還原範例快照", exact: true });
    await expect(data).toBeVisible();
    await expect(reset).toBeFocused();
    await expect(restore).toBeVisible();
    await expect(restore).toBeInViewport();

    const listbox = page.getByRole("listbox");
    await page.getByTestId("settings-mobile-back").tap();
    await expect(finder).toBeFocused();
    await expect(finder).toHaveValue("範例");
    await expect(listbox).toHaveCount(0);
    await finder.tap();
    await expect(option).toBeVisible();
    await finder.press("Escape");
    await expect(finder).toHaveValue("");
    await expect(finder).toBeFocused();
    await expect(listbox).toHaveCount(0);
    await finder.press("Escape");
    await expect(finder).not.toBeFocused();
    await expect(page.getByTestId("settings-mobile-root")).toBeVisible();
  });
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale, reducedMotion: "reduce" });
    test.use({ hasTouch: true, isMobile: true });

    test("the title, the index and the search fit, and motion is off", async ({ page }) => {
      await openSettings(page);
      const finder = page.getByTestId("settings-finder-input");
      await expect(finder).toHaveAttribute("placeholder", FINDER_LABEL[locale]);
      await expect(finder).toHaveAccessibleName(FINDER_LABEL[locale]);
      await expectNoSidewaysScroll(page, "at rest");

      await checkPhoneSettingsCopy(page);

      await finder.fill("GitHub");
      const listbox = page.getByRole("listbox");
      await expect(listbox).toBeVisible();
      const panel = (await page.locator(".settings-finder-panel").boundingBox())!;
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(390);
      expect(panel.y + panel.height).toBeLessThanOrEqual(844);
      await expect(page.getByTestId("settings-finder-option").first()).toBeVisible();

      // A result jumps to its row; reduced motion goes there at once.
      await page.getByTestId("settings-finder-option").first().click();
      await expect
        .poll(() =>
          page.evaluate(() => Boolean((document.activeElement as HTMLElement | null)?.closest("[data-setting]"))),
        )
        .toBe(true);
      await expect(listbox).toHaveCount(0);
      await expectNoSidewaysScroll(page, "after finding a setting");

      await page.getByTestId("settings-mobile-back").click();
      await expect(finder).toBeFocused();
      await expect(finder).toHaveValue("GitHub");
      await expect(finder).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator(".settings-finder-panel")).toHaveCount(0);
      const dataPage = page.getByTestId("settings-mobile-data");
      await expect(dataPage).toBeVisible();
      await expect(dataPage).toBeInViewport();
      await dataPage.click();
      const toggle = page.getByTestId("privacy-footprint-toggle");
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      const report = page.locator(".settings-report");
      await expect(report).toBeVisible();
      expect(await report.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
      await expectNoSidewaysScroll(page, "with a report open");
    });
  });
}
