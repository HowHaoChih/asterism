import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Preferences Pack on the rendered page: export as a file and to the clipboard, the preview of an
 * import, apply and cancel, refused packs, and the dialog in both themes, five languages and at
 * 390px. Fully offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

const SCHEMA = "asterism.preferences.v1";
const TOKEN = `ghp_${"e".repeat(36)}`;
/** What another device exported: other theme, accent, size, density and goals. */
const PACK = {
  "appearance.theme": "dark",
  "appearance.accent": "cobalt",
  "appearance.readingSize": "comfortable",
  "appearance.motion": "system",
  "lists.density": "compact",
  "goals.newStars": 12,
};
const packText = (preferences: object, schema = SCHEMA) => JSON.stringify({ schema, preferences });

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

const pack = (page: Page, name: string): Locator => page.getByTestId(`preferences-pack-${name}`);

async function openPack(page: Page, theme: "light" | "dark" = "light"): Promise<Locator> {
  // Only on the first load: a later start has to find what the app itself has stored.
  await page.addInitScript(
    ([value, token]) => {
      if (localStorage.getItem("asterism_secret_probe")) return;
      localStorage.setItem("asterism_secret_probe", token);
      localStorage.setItem("asterism_theme", value);
    },
    [theme, TOKEN],
  );
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-settings-mobile" : "nav-settings").click();
  await expect(page.getByTestId("appearance-studio")).toBeVisible();
  await pack(page, "open").click();
  const dialog = pack(page, "modal");
  await expect(dialog).toBeVisible();
  return dialog;
}

const toImport = (page: Page) => pack(page, "modal").getByRole("tab").nth(1).click();

async function preview(page: Page, text: string): Promise<void> {
  await pack(page, "text").fill(text);
  await pack(page, "read").click();
}

const keysIn = (list: Locator) =>
  list.locator("[data-preference]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.preference));

/** The entries of this app except the session's own secret. */
const stored = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter((key) => /^asterism(?!_secret|_v2)/.test(key))
        .sort()
        .map((key) => [key, localStorage.getItem(key)]),
    ),
  );

/** The page and everything visible in the dialog stay inside the screen. */
async function expectFits(page: Page, where: string): Promise<void> {
  const report = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const dialog = document.querySelector<HTMLElement>('[data-testid="preferences-pack-modal"]')!;
    const nodes = [dialog, ...dialog.querySelectorAll<HTMLElement>("*:not(.sr-only)")];
    return {
      page: document.documentElement.scrollWidth - width,
      outside: nodes
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.left < -0.5 || box.right > width + 0.5);
        })
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`),
      // Cut-off text: anything wider than its own box.
      clipped: nodes
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`),
      tall: dialog.getBoundingClientRect().height > innerHeight,
    };
  });
  expect(report, where).toEqual({ page: 0, outside: [], clipped: [], tall: false });
}

for (const device of [
  { name: "1440px", viewport: { width: 1440, height: 900 }, touch: false },
  { name: "390px", viewport: { width: 390, height: 844 }, touch: true },
]) {
  test.describe(device.name, () => {
    test.use({ viewport: device.viewport, hasTouch: device.touch, isMobile: device.touch });

    test("exports the preferences as a file and to the clipboard, without a secret", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const dialog = await openPack(page);
      const shown = (await pack(page, "json").textContent())!;
      const data = JSON.parse(shown);
      expect(Object.keys(data)).toEqual(["schema", "exportedOn", "preferences"]);
      expect(data.schema).toBe(SCHEMA);
      expect(data.preferences).toMatchObject({
        "general.language": "zh-TW",
        "appearance.theme": "light",
        "appearance.accent": "ink",
        "lists.density": "comfortable",
        "goals.newStars": 5,
      });
      await expect(dialog).not.toContainText(TOKEN);

      await pack(page, "copy").click();
      await expect(pack(page, "status")).toHaveText("已複製到剪貼簿。");
      const clipboard = await page.evaluate(() => navigator.clipboard.readText());
      // Windows turns the line breaks of the clipboard into its own.
      expect(clipboard.replace(/\r\n/g, "\n")).toBe(shown);

      const [download] = await Promise.all([page.waitForEvent("download"), pack(page, "download").click()]);
      expect(download.suggestedFilename()).toBe(`asterism-preferences-${data.exportedOn}.json`);
      expect(readFileSync(await download.path(), "utf8")).toBe(shown);

      // Its own file has nothing to change.
      await toImport(page);
      await pack(page, "file").setInputFiles(await download.path());
      await expect(pack(page, "preview")).toBeVisible();
      await expect(pack(page, "changed")).toHaveCount(0);
      await expect(pack(page, "apply")).toBeDisabled();
    });

    test("previews a pack, cancels without a trace, then applies it", async ({ page }) => {
      await openPack(page);
      const before = await stored(page);
      await toImport(page);
      await preview(page, packText(PACK));
      expect(await keysIn(pack(page, "changed"))).toEqual([
        "appearance.theme",
        "appearance.accent",
        "appearance.readingSize",
        "lists.density",
        "goals.newStars",
      ]);
      expect(await keysIn(pack(page, "unchanged"))).toEqual(["appearance.motion"]);
      await expectFits(page, "preview");
      await pack(page, "cancel").click();
      await expect(pack(page, "modal")).toHaveCount(0);
      await expect(pack(page, "open")).toBeFocused();
      expect(await stored(page)).toEqual(before);

      await pack(page, "open").click();
      await toImport(page);
      await preview(page, packText(PACK));
      await page.evaluate(() => Object.assign(window, { notReloaded: true }));
      await pack(page, "apply").click();
      await expect(pack(page, "done")).toBeVisible();
      await expect(pack(page, "failed")).toHaveCount(0);
      const html = page.locator("html");
      // Everything shows at once, without a reload.
      await expect(html).toHaveAttribute("data-theme", "dark");
      await expect(html).toHaveAttribute("data-accent", "cobalt");
      await expect(html).toHaveAttribute("data-font-scale", "comfortable");
      await expectFits(page, "done");
      await pack(page, "finish").click();
      await expect(pack(page, "applied")).toHaveText("已套用 5 項偏好設定。");
      const explore = page.getByTestId(device.touch ? "nav-explore-mobile" : "nav-explore");
      const list = page.locator("ul[data-density]", { has: page.getByTestId("repo-row") }).first();
      await explore.click();
      await expect(list).toHaveAttribute("data-density", "compact");
      expect(await page.evaluate(() => (window as { notReloaded?: boolean }).notReloaded)).toBe(true);

      // The next start finds the same.
      await page.reload();
      await expect(html).toHaveAttribute("data-theme", "dark");
      await expect(html).toHaveAttribute("data-accent", "cobalt");
      await expect(list).toHaveAttribute("data-density", "compact");
      const after = await stored(page);
      expect(after["asterism:list-density"]).toBe("compact");
      expect(JSON.parse(after["asterism:curation-habit-goals"]!)).toMatchObject({ newStars: 12, notesWritten: 3 });
    });

    test("refuses what is not a pack and writes nothing", async ({ page }) => {
      await openPack(page);
      const before = await stored(page);
      await toImport(page);
      for (const [text, message] of [
        ["", "沒有內容"],
        ['{"schema":', "不是完整的 JSON"],
        ['{"version":3,"config":{},"repos":{}}', "不是偏好設定包"],
        [packText(PACK, "asterism.preferences.v7"), "較新的 Asterism"],
        [packText({ token: TOKEN }), "沒有這個版本認得"],
        [" ".repeat(33 * 1024), "超過 32 KB"],
      ]) {
        await preview(page, text);
        await expect(pack(page, "problem")).toContainText(message);
        await expect(pack(page, "text")).toHaveAttribute("aria-invalid", "true");
        await expect(pack(page, "apply")).toHaveCount(0);
      }
      await expectFits(page, "with a problem");

      await pack(page, "file").setInputFiles({
        name: "backup.json",
        mimeType: "application/json",
        buffer: Buffer.alloc(200_000, "x"),
      });
      await expect(pack(page, "problem")).toContainText("超過 32 KB");

      // One bad value does not spoil the rest, and is not repeated on the page.
      await preview(page, packText({ ...PACK, "appearance.accent": "<b>red</b>", other: 1 }));
      expect(await keysIn(pack(page, "invalid"))).toEqual(["appearance.accent"]);
      await expect(pack(page, "summary")).toContainText("略過 1 個不認得的項目");
      await expect(pack(page, "modal")).not.toContainText("red");
      expect(await stored(page)).toEqual(before);
    });
  });
}

test("works from the keyboard alone", async ({ page }) => {
  await openPack(page);
  const dialog = pack(page, "modal");
  const inside = () => dialog.evaluate((el) => el.contains(document.activeElement));
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("tab").first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab").nth(1)).toBeFocused();
  await expect(pack(page, "text")).toBeVisible();

  await pack(page, "text").focus();
  await page.keyboard.insertText(packText({ "appearance.accent": "rose" }));
  for (let i = 0; i < 2; i += 1) await page.keyboard.press("Tab");
  await expect(pack(page, "read")).toBeFocused();
  await page.keyboard.press("Enter");
  // The new step takes the focus, and Tab stays in the dialog.
  await expect(dialog.getByRole("heading", { level: 3, name: "預覽" })).toBeFocused();
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press("Tab");
    expect(await inside()).toBe(true);
  }
  await pack(page, "apply").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-accent", "rose");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(pack(page, "open")).toBeFocused();
  await expect(pack(page, "applied")).toHaveText("已套用 1 項偏好設定。");
});

test("a pack without a fixed theme follows the system at once", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openPack(page, "light");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "light");
  await toImport(page);
  await preview(page, packText({ "appearance.theme": "system" }));
  await pack(page, "apply").click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveAttribute("data-theme", "light");
});

test("goes on in the language of the pack", async ({ page }) => {
  await openPack(page);
  await toImport(page);
  await preview(page, packText({ "general.language": "en" }));
  await pack(page, "apply").click();
  await expect(page.getByRole("dialog", { name: "Preferences Pack" })).toBeVisible();
  await expect(pack(page, "done")).toContainText("1 preference applied");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`390px ${locale} ${theme}`, () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale });

      test("every step fits, reads well and has room for a finger", async ({ page }) => {
        const dialog = await openPack(page, theme);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const check = async (where: string) => {
          await expectFits(page, `${locale} ${theme} ${where}`);
          const small = await dialog.locator("button, summary").evaluateAll((controls) =>
            controls
              .filter((el) => el.getBoundingClientRect().height < 40)
              .map((el) => `${el.textContent} ${el.getBoundingClientRect().height}`),
          );
          expect(small, where).toEqual([]);
        };
        await check("export");
        await toImport(page);
        await preview(page, "{");
        await expect(pack(page, "problem")).toBeVisible();
        await check("problem");
        await preview(
          page,
          packText({ ...PACK, "appearance.theme": theme === "light" ? "dark" : "light", "goals.notesWritten": 0 }),
        );
        await expect(pack(page, "invalid")).toBeVisible();
        await pack(page, "unchanged").locator("summary").click();
        await check("preview");
        await pack(page, "apply").click();
        await expect(pack(page, "done")).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme === "light" ? "dark" : "light");
        await check("done");
      });
    });
  }
}
