import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The syndication feed studio on the demo library, in both themes, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    return LOCAL_HOSTS.includes(new URL(url).hostname) ? route.continue() : route.abort();
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** Neither the page nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page) {
  await settle(page);
  const wide = await page.evaluate(() => {
    const root = document.documentElement;
    const dialog = document.querySelector('[data-testid="syndication-feed-modal"]')!;
    // The raw feed may scroll inside its own frame, and hidden captions are one pixel wide.
    const boxes = [dialog, ...dialog.querySelectorAll("div, p:not(.sr-only), dl")];
    return {
      page: root.scrollWidth - root.clientWidth,
      boxes: boxes.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.outerHTML.slice(0, 120)),
      blocks: [...dialog.querySelectorAll("button, p, input, textarea, select, label, pre")]
        .filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return left < -0.5 || right > root.clientWidth + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ page: 0, boxes: [], blocks: [] });
}

const FORMATS = [
  { tab: "JSON Feed 1.1", extension: "json", entries: null },
  { tab: "RSS 2.0", extension: "rss.xml", entries: "item" },
  { tab: "Atom 1.0", extension: "atom.xml", entries: "entry" },
] as const;

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`the feed is configured, copied and downloaded in a ${width}px ${theme} window`, async ({
      page,
      context,
    }) => {
      test.slow();
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.getByTestId(width < 640 ? "nav-library-mobile" : "nav-library").click();

      // Opened with the keyboard alone.
      const trigger = page.getByTestId("library-export");
      await trigger.focus();
      await page.keyboard.press("Enter");
      const item = page.getByTestId("library-syndication-feed");
      await item.focus();
      await page.keyboard.press("Enter");
      const studio = page.getByTestId("syndication-feed-modal");
      await expect(studio).toBeVisible();
      await expectFits(page);

      // A long word may not push the dialog apart either.
      const title = studio.getByLabel("訂閱源標題");
      await title.fill("x".repeat(200));
      await expectFits(page);
      await title.fill("E2E Picks");
      await studio.getByRole("checkbox").check();
      await studio.getByLabel("作者名稱").fill("Ann Lee");
      await expectFits(page);

      const code = studio.getByTestId("syndication-feed-code");
      await studio.getByRole("tab", { name: FORMATS[0].tab }).focus();
      let count = 0;
      for (const { tab, extension, entries } of FORMATS) {
        await expect(studio.getByRole("tab", { name: tab })).toBeFocused();
        await expect(studio.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
        await expect(code).toContainText("E2E Picks");
        await expect(code).toContainText("Ann Lee");
        await expectFits(page);

        const text = (await code.textContent())!;
        if (entries === null) {
          const feed = JSON.parse(text) as { version: string; items: Array<{ url: string }> };
          expect(feed.version).toBe("https://jsonfeed.org/version/1.1");
          count = feed.items.length;
          expect(count).toBeGreaterThan(3);
          expect(feed.items.every(({ url }) => url.startsWith("https://github.com/"))).toBe(true);
        } else {
          const parsed = await code.evaluate((el, name) => {
            const doc = new DOMParser().parseFromString(el.textContent ?? "", "application/xml");
            return {
              error: doc.querySelector("parsererror")?.textContent ?? null,
              entries: doc.getElementsByTagName(name).length,
            };
          }, entries);
          expect(parsed).toEqual({ error: null, entries: count });
        }

        await studio.getByRole("button", { name: `複製 ${tab}` }).click();
        await expect(studio.getByTestId("syndication-feed-status")).toHaveText(`已複製 ${tab}`);
        // Windows turns the line breaks of the clipboard into its own.
        const clipboard = await page.evaluate(() => navigator.clipboard.readText());
        expect(clipboard.replace(/\r\n/g, "\n")).toBe(text);
        const download = page.waitForEvent("download");
        await studio.getByRole("button", { name: `下載 .${extension}` }).click();
        const file = await download;
        expect(file.suggestedFilename()).toBe(`syndication-e2e-picks.${extension}`);
        expect(await readFile(await file.path(), "utf8")).toBe(text);

        await studio.getByRole("tab", { name: tab }).focus();
        await page.keyboard.press("ArrowRight");
      }

      await page.keyboard.press("Escape");
      await expect(studio).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });
  }
}
