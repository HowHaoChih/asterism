import { expect, test, type Locator, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/**
 * Two places of the Library on phones: the comparison is a page, and the selection bar says in
 * words what its buttons do. In five languages, at the default and the largest font size, in both
 * themes. Offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const WORDS = {
  "zh-TW": { lists: "加入清單", tag: "規則打標" },
  "zh-CN": { lists: "加入清单", tag: "规则打标" },
  en: { lists: "Add to list", tag: "Tag by rules" },
  ja: { lists: "リストに追加", tag: "ルールでタグ付け" },
  ko: { lists: "목록에 추가", tag: "규칙 태그" },
} as const;
type Lang = keyof typeof WORDS;
const LANGS = Object.keys(WORDS) as Lang[];

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

async function openLibrary(page: Page, lang: Lang, fontScale: string): Promise<void> {
  await page.addInitScript(
    ([language, scale]) => {
      localStorage.setItem("asterism_ui_language", language);
      localStorage.setItem(
        "asterism:appearance-preferences",
        JSON.stringify({ accent: "ink", fontScale: scale, motion: "system" }),
      );
    },
    [lang, fontScale],
  );
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await expect(page.locator("li.library-row").first()).toBeVisible();
}

const setInsets = (page: Page, insets: Record<"top" | "right" | "bottom" | "left", number>) =>
  page.evaluate((values) => {
    for (const [side, px] of Object.entries(values)) {
      document.documentElement.style.setProperty(`--safe-${side}`, `${px}px`);
    }
  }, insets);

const boxOf = async (page: Page, target: Locator) => {
  await settle(page);
  const { x, y, width, height } = (await target.boundingBox())!;
  return [x, y, width, height].map(Math.round);
};

/** What sticks out of the dialog, and any sideways scroll of its content. */
const sideways = (dialog: Locator) =>
  dialog.evaluate((el) => {
    const { left, right } = el.getBoundingClientRect();
    const found: string[] = [];
    for (const part of el.querySelectorAll<HTMLElement>("button, h2, h3, dt, dd, [role='tab']")) {
      const box = part.getBoundingClientRect();
      if (box.width > 1 && part.checkVisibility() && (box.left < left - 0.5 || box.right > right + 0.5)) {
        found.push(`${part.tagName} ${part.textContent?.trim().slice(0, 30)}`);
      }
    }
    for (const part of el.querySelectorAll<HTMLElement>(".overflow-y-auto")) {
      if (part.scrollWidth > part.clientWidth) found.push(`scrolls by ${part.scrollWidth - part.clientWidth}`);
    }
    return found;
  });

async function openComparison(page: Page) {
  // The tabs: starred, releases, similar tools, skipped.
  await page.getByRole("tab").nth(2).click();
  const opener = page.getByTestId("library-cluster").first().locator("header button");
  await opener.click();
  const dialog = page.getByTestId("library-compare-dialog");
  await expect(dialog).toBeVisible();
  return { opener, dialog };
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
]) {
  for (const lang of LANGS) {
    for (const fontScale of ["default", "large"]) {
      test.describe(`${viewport.width}px ${lang} ${fontScale}`, () => {
        test.use({ viewport, hasTouch: true, isMobile: true, colorScheme: "light" });

        test("the selection bar names its buttons and stays off the tab bar", async ({ page }, testInfo) => {
          await openLibrary(page, lang, fontScale);
          await page.getByTestId("library-select-mode").tap();
          await page.locator("li.library-row .library-row-title").first().tap();
          const bar = page.getByRole("toolbar");
          await expect(bar).toBeInViewport({ ratio: 1 });
          for (const theme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme: theme });
            await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
            await page.screenshot({ path: testInfo.outputPath(`bar-${theme}.png`) });
          }

          const lists = bar.getByRole("button", { name: WORDS[lang].lists, exact: true });
          const tag = bar.getByRole("button", { name: WORDS[lang].tag, exact: true });
          for (const [button, words] of [
            [lists, WORDS[lang].lists],
            [tag, WORDS[lang].tag],
          ] as const) {
            // The text as painted: hidden words do not count.
            await expect(button).toHaveText(words, { useInnerText: true });
          }

          // Every button is whole, and a finger 21px above or below its middle still hits it.
          const faults = await bar.evaluate((el) => {
            const frame = el.getBoundingClientRect();
            const found: string[] = [];
            for (const button of el.querySelectorAll<HTMLElement>("button")) {
              const name = button.getAttribute("aria-label");
              const box = button.getBoundingClientRect();
              // Not scrollWidth: that counts the pseudo element that widens the touch target.
              const content = document.createRange();
              content.selectNodeContents(button);
              const inner = content.getBoundingClientRect();
              if (inner.left < box.left - 0.5 || inner.right > box.right + 0.5) found.push(`${name} is cut off`);
              if (box.left < frame.left || box.right > frame.right) found.push(`${name} sticks out`);
              for (const dy of [-21, 0, 21]) {
                const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2 + dy);
                if (!button.contains(hit)) found.push(`${name} misses a tap at ${dy}`);
              }
            }
            return found;
          });
          expect(faults).toEqual([]);

          const edge = (await page.getByTestId("shell-tabbar").boundingBox())!.y;
          for (const top of [0, 1e6]) {
            await page.locator("main").evaluate((el, y) => el.scrollTo({ top: y, behavior: "instant" }), top);
            const box = (await bar.boundingBox())!;
            expect(box.y + box.height).toBeLessThanOrEqual(edge);
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
            // It is a bar, not a panel: most of the list stays readable.
            expect(box.height).toBeLessThanOrEqual(viewport.height / 5);
          }

          // One step back for the menu, the next for the selection, and the view stays.
          await lists.tap();
          const menu = page.locator(".library-popover-sheet");
          await expect(menu).toBeVisible();
          await page.goBack();
          await expect(menu).toHaveCount(0);
          await expect(lists).toBeFocused();
          await expect(bar).toBeVisible();
          await page.goBack();
          await expect(bar).toHaveCount(0);
          await expect(page.getByTestId("nav-library-mobile")).toHaveAttribute("aria-current", "page");
        });

        test("the comparison fills the screen, turns with it and gives the focus back", async ({ page }, testInfo) => {
          await openLibrary(page, lang, fontScale);
          const { opener, dialog } = await openComparison(page);
          await settle(page);
          for (const theme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme: theme });
            await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
            await page.screenshot({ path: testInfo.outputPath(`compare-${theme}.png`) });
          }
          const { width, height } = viewport;
          expect(await boxOf(page, dialog)).toEqual([0, 0, width, height]);
          expect(await sideways(dialog)).toEqual([]);

          // One project below the other.
          const cards = dialog.getByTestId("compare-cards").locator(":scope > li");
          expect(await cards.count()).toBeGreaterThanOrEqual(2);
          const edges = await cards.evaluateAll((all) => all.map((el) => el.getBoundingClientRect()));
          expect(new Set(edges.map(({ x }) => Math.round(x))).size).toBe(1);
          for (let i = 1; i < edges.length; i += 1) {
            expect(edges[i].top).toBeGreaterThanOrEqual(edges[i - 1].bottom - 1);
          }

          // The content keeps clear of the insets, and shadows in its colour paint the strips.
          for (const [left, right] of [[47, 0], [0, 47], [47, 47]]) {
            await setInsets(page, { top: 47, right, bottom: 34, left });
            expect(await boxOf(page, dialog)).toEqual([left, 47, width - left - right, height - 47 - 34]);
            expect(await sideways(dialog)).toEqual([]);
            const painted = await dialog.evaluate((el) => {
              const { boxShadow, backgroundColor } = getComputedStyle(el);
              return boxShadow.split(backgroundColor).length - 1;
            });
            expect(painted, "below, above, left and right").toBe(4);
          }
          await setInsets(page, { top: 0, right: 0, bottom: 0, left: 0 });

          // On its side the phone is as wide as a small window: a dialog again, inside the screen.
          await page.setViewportSize({ width: height, height: width });
          await expect(dialog.locator("thead th[scope=col]")).toHaveCount(edges.length);
          const [x, y, w, h] = await boxOf(page, dialog);
          expect(Math.abs(2 * x + w - height)).toBeLessThanOrEqual(1);
          expect(w).toBeLessThanOrEqual(Math.round(height * 0.9));
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y + h).toBeLessThanOrEqual(width);
          await page.screenshot({ path: testInfo.outputPath("compare-landscape.png") });
          await page.setViewportSize(viewport);
          await expect(cards).toHaveCount(edges.length);
          expect(await boxOf(page, dialog)).toEqual([0, 0, width, height]);
          expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

          await page.goBack();
          await expect(dialog).toHaveCount(0);
          await expect(opener).toBeFocused();
          await expect(page.getByTestId("nav-library-mobile")).toHaveAttribute("aria-current", "page");
        });
      });
    }
  }
}

for (const viewport of [
  { width: 740, height: 390 },
  { width: 767, height: 900 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("the comparison is a page of one column wherever there is a tab bar", async ({ page }) => {
      await openLibrary(page, "zh-TW", "default");
      const { dialog } = await openComparison(page);
      expect(await boxOf(page, dialog)).toEqual([0, 0, viewport.width, viewport.height]);
      await expect(dialog.getByTestId("compare-cards")).toBeVisible();
      await expect(dialog.locator("table")).toHaveCount(0);
      expect(await sideways(dialog)).toEqual([]);
    });
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
]) {
  test.describe(`${viewport.width}px desktop`, () => {
    test.use({ viewport });

    test("the comparison keeps its width and the selection bar its one line", async ({ page }) => {
      await openLibrary(page, "zh-TW", "default");
      const row = page.locator("li.library-row").first();
      await row.hover();
      await row.getByRole("checkbox").click();
      const bar = page.getByRole("toolbar");
      for (const words of Object.values(WORDS["zh-TW"])) {
        await expect(bar.getByText(words, { exact: true }).first()).toBeVisible();
      }
      expect(Math.round((await bar.boundingBox())!.height)).toBe(40);
      await page.keyboard.press("Escape");
      await expect(bar).toHaveCount(0);

      const { opener, dialog } = await openComparison(page);
      const columns = await dialog.locator("thead th[scope=col]").count();
      expect(columns).toBeGreaterThanOrEqual(2);
      const wanted = Math.min(Math.max(560, 216 + columns * 232), viewport.width * 0.9);
      const [x, , width] = await boxOf(page, dialog);
      expect(width).toBe(Math.round(wanted));
      expect(Math.abs(2 * x + width - viewport.width)).toBeLessThanOrEqual(1);
      await expect(dialog.getByTestId("compare-cards")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    });
  });
}
