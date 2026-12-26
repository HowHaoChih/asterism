import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** Starter Packs for somebody who already has a list: browse, preview and add on top. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const SEED_KEY = "asterism_v2_state_fallback";
const PACK = "systems-local-first";

/** Two members of the pack are tracked with hand-tuned values, one is excluded. */
const OWN = [
  { login: "mitchellh", note: "my own note", weight: 2.5 },
  { login: "BurntSushi", note: "", weight: 0.5 },
  { login: "outsider", note: "not in any pack", weight: 1 },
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
    // A GitHub token on this machine must not reach the app.
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});
test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function openLive(page: Page, { theme = "light", uiLanguage = "zh-TW" } = {}) {
  const state = {
    demoSeed: false,
    config: {
      mode: "live",
      me: "reader",
      uiLanguage,
      tastemakers: OWN,
      excludedPeople: { dtolnay: "not for me" },
    },
    repos: {},
    events: [],
    decisions: {},
  };
  await page.addInitScript(
    ([key, json, value, language]) => {
      if (sessionStorage.getItem("prepared")) return;
      sessionStorage.setItem("prepared", "1");
      localStorage.setItem(key, json);
      localStorage.setItem("asterism_theme", value);
      localStorage.setItem("asterism_ui_language", language);
    },
    [SEED_KEY, JSON.stringify(state), theme, uiLanguage] as const,
  );
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function openPeople(page: Page) {
  const narrow = page.viewportSize()!.width < 768;
  await page.getByTestId(narrow ? "nav-people-mobile" : "nav-people").click();
  await expect(page.getByTestId("open-starter-packs")).toBeVisible();
}

/** Neither the page nor the dialog may scroll sideways, and nothing leaves the screen. */
async function expectFits(page: Page) {
  await settle(page);
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    const dialog = document.querySelector('[data-testid="starter-packs-dialog"]');
    const boxes = dialog ? [dialog, ...dialog.querySelectorAll("*")] : [];
    return Math.max(
      root.scrollWidth - root.clientWidth,
      main.scrollWidth - main.clientWidth,
      ...boxes.map((el) => {
        const { left, right, width } = el.getBoundingClientRect();
        return width === 0 ? 0 : Math.max(-left, right - root.clientWidth);
      }),
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
}

/** How many people the saved state follows; the app saves shortly after a change. */
const savedCount = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((done, fail) => {
        const open = indexedDB.open("asterism_v2");
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction("state").objectStore("state").get("section:config");
          get.onsuccess = () => {
            open.result.close();
            done((get.result as { tastemakers?: unknown[] } | undefined)?.tastemakers?.length ?? 0);
          };
        };
      }),
  );

/** The followed people as the app itself hands them out. */
async function copyList(page: Page) {
  await page.getByTestId("people-export").click();
  await page.getByTestId("people-export-copy").click();
  await expect(page.getByTestId("people-export-status")).not.toBeEmpty();
  const pack = await page.evaluate(() => navigator.clipboard.readText());
  return (JSON.parse(pack) as { tastemakers: typeof OWN }).tastemakers;
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`adds a pack on top of the list in a ${width}px ${theme} window`, async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.setViewportSize({ width, height: 844 });
      await openLive(page, { theme });
      await openPeople(page);
      await expect(page.getByTestId("coldstart-card")).toHaveCount(0);
      await expectFits(page);

      const trigger = page.getByTestId("open-starter-packs");
      await trigger.click();
      const dialog = page.getByTestId("starter-packs-dialog");
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      await expect(dialog.locator('li[data-testid^="starter-pack-"]')).toHaveCount(10);
      const diff = dialog.getByTestId(`starter-pack-${PACK}-diff`);
      await expect(diff).toHaveText("新增 21 位3 位已追蹤或已排除");

      await dialog.getByTestId(`starter-pack-${PACK}-preview`).click();
      const roster = dialog.getByTestId(`starter-pack-${PACK}-roster`);
      await expect(roster.locator('[data-status="new"]')).toHaveCount(21);
      await expect(roster.locator('[data-status="tracked"]')).toHaveCount(2);
      await expect(roster.locator('[data-status="excluded"]')).toHaveText(/@dtolnay.*已排除/);
      await expectFits(page);

      const apply = dialog.getByTestId(`starter-pack-${PACK}-apply`);
      await apply.click();
      await expect(diff).toHaveText("新增 0 位24 位已追蹤或已排除");
      await expect(apply).toHaveText("已全部涵蓋");
      await expect(apply).toHaveAttribute("aria-disabled", "true");
      await expect(apply).toBeFocused();
      await expect(page.getByTestId("safety-confirm-dialog")).toHaveCount(0);
      await expect(page.getByTestId("toast-region")).toContainText("21");
      await expectFits(page);

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();

      // Still there after a reload, with the hand-tuned notes and weights untouched.
      await expect.poll(() => savedCount(page)).toBe(24);
      await page.reload();
      await openPeople(page);
      const after = await copyList(page);
      expect(after).toHaveLength(24);
      for (const own of OWN) expect(after).toContainEqual(own);
      expect(after.map((person) => person.login)).not.toContain("dtolnay");
    });

    test(`opens from the command palette in a ${width}px ${theme} window`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openLive(page, { theme });
      // The palette works from the first view, without visiting People.
      await expect(page.locator("main")).toBeVisible();
      await page.keyboard.press("Control+k");
      const palette = page.getByTestId("command-palette");
      await palette.getByRole("combobox").fill("starter packs");
      await expect(palette.locator('[data-key="starter-packs"]')).toBeVisible();
      await page.keyboard.press("Enter");
      const dialog = page.getByTestId("starter-packs-dialog");
      await expect(dialog.getByTestId(`starter-pack-${PACK}-diff`)).toContainText("新增 21 位");
      await expectFits(page);
      await dialog.getByRole("button", { name: "關閉 Starter Packs" }).click();
      await expect(dialog).toHaveCount(0);
    });
  }
}

for (const uiLanguage of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test(`the People header and the dialog fit a phone in ${uiLanguage}`, async ({ page }) => {
    await openLive(page, { uiLanguage });
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      if (width === 390) await openPeople(page);
      const gaps = await page.locator("header.page-chrome .page-header-row").evaluate((el) => {
        const boxes = [...el.querySelectorAll("h1, button")].map((b) => b.getBoundingClientRect());
        return boxes.slice(1).map((box, i) => box.left - boxes[i].right);
      });
      expect(Math.min(...gaps), `${width}px`).toBeGreaterThanOrEqual(4);
      await expectFits(page);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("open-starter-packs").click();
    await page.getByTestId(`starter-pack-${PACK}-preview`).click();
    await expectFits(page);
  });
}

test("in the demo, the confirmation stays on top of the dialog", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("starter packs");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("starter-packs-dialog");
  await dialog.getByTestId(`starter-pack-${PACK}-apply`).click();
  const confirm = page.getByTestId("safety-confirm-dialog");
  await expect(confirm).toBeVisible();
  // A real click: it fails when something covers the button.
  await confirm.getByRole("button").last().click({ trial: true });
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(dialog).toBeVisible();
});
