import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The recap since the last visit on desktop and phone, in both themes and all five languages. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const TITLES = {
  "zh-TW": "上次造訪後的變化",
  "zh-CN": "上次访问后的变化",
  en: "Since your last visit",
  ja: "前回の訪問からの変化",
  ko: "지난 방문 이후 변화",
} as const;
const STORAGE_KEY = "asterism:last-visit:demo";
const SECTIONS = ["archived", "license", "releases", "stars", "health", "added", "removed"] as const;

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
  await openApp(page);
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

async function openRecap(page: Page) {
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("last visit");
  await page.keyboard.press("Enter");
  const recap = page.getByTestId("since-last-visit-modal");
  await expect(recap).toBeVisible();
  return recap;
}

/**
 * Turns the record of the first visit into one of nine days ago, in which the library looked
 * different, so that the demo data of today shows changes. The demo library holds no licenses,
 * releases or archived projects; the unit tests cover those.
 */
async function rewindVisit(page: Page) {
  await page.evaluate((key) => {
    type Row = [string, number, number, string, number, string | null, number | null, number, number, number];
    const saved = JSON.parse(localStorage.getItem(key)!) as { visitAt: string; repos: Row[] };
    saved.visitAt = new Date(Date.now() - 9 * 86_400_000).toISOString();
    const [stars, woken, recovered, added] = saved.repos;
    stars![2] = Math.round(stars![2] / 3);
    woken![4] -= 300 * 86_400;
    recovered![8] = 5;
    // Not in the library back then.
    saved.repos.splice(saved.repos.indexOf(added!), 1);
    saved.repos.push([
      "some-organization/a-rather-long-repository-name-that-has-to-wrap-on-a-phone",
      0, 10, "MIT", 1_700_000_000, null, null, 0, 50, 1_700_000_000,
    ]);
    localStorage.setItem(key, JSON.stringify(saved));
  }, STORAGE_KEY);
  await openApp(page);
}

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(page: Page) {
  await settle(page);
  const overflow = await page.getByTestId("since-last-visit-modal").evaluate((box) => {
    const root = document.documentElement;
    const rect = box.getBoundingClientRect();
    const scrollers = [box, ...box.querySelectorAll("*")].filter((el) =>
      ["auto", "scroll"].includes(getComputedStyle(el).overflowY),
    );
    const right = [...box.querySelectorAll("*:not(.sr-only)")].map((el) => el.getBoundingClientRect().right);
    return Math.max(
      root.scrollWidth - root.clientWidth,
      -rect.left,
      rect.right - window.innerWidth,
      -rect.top,
      rect.bottom - window.innerHeight,
      ...right.map((edge) => edge - rect.right),
      ...scrollers.map((el) => el.scrollWidth - el.clientWidth),
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
}

/** Opens every folded section and returns the ones there are. */
async function unfoldAll(page: Page) {
  const present: string[] = [];
  for (const section of SECTIONS) {
    const button = page.getByTestId(`since-last-visit-section-${section}`);
    if ((await button.count()) === 0) continue;
    present.push(section);
    if ((await button.getAttribute("aria-expanded")) === "false") await button.click();
    await expect(page.getByTestId(`since-last-visit-list-${section}`)).toBeVisible();
  }
  return present;
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("records the first visit, then shows, exports and marks the changes", async ({ page, context }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        let recap = await openRecap(page);
        await expect(recap).toHaveAttribute("lang", "zh-TW");
        await expect(recap).toHaveAttribute("data-status", "first_visit");
        await expect(recap.getByRole("heading", { name: TITLES["zh-TW"] })).toBeVisible();
        await expectFits(page);
        await recap.getByTestId("since-last-visit-done").click();
        await expect(recap).toBeHidden();

        await rewindVisit(page);
        const trigger = page.getByTestId(width < 768 ? "open-command-palette-mobile" : "open-command-palette");
        await trigger.focus();
        recap = await openRecap(page);
        await expect(recap).toHaveAttribute("data-status", "changes");
        await expect(recap.getByTestId("since-last-visit-date")).toContainText("9 天前");
        await expectFits(page);

        // A section unfolds from the keyboard, and its button stays where it is.
        const stars = recap.getByTestId("since-last-visit-section-stars");
        await stars.focus();
        const top = (await stars.boundingBox())!.y;
        await page.keyboard.press("Enter");
        await expect(recap.getByTestId("since-last-visit-list-stars")).toContainText("+200%");
        await expect(stars).toBeFocused();
        expect((await stars.boundingBox())!.y).toBeCloseTo(top, 0);
        expect(await unfoldAll(page)).toEqual(["stars", "health", "added", "removed"]);
        await expectFits(page);

        await recap.getByTestId("since-last-visit-copy").click();
        await expect(recap.getByTestId("since-last-visit-export-status")).toHaveText("已複製摘要");
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        const downloading = page.waitForEvent("download");
        await recap.getByTestId("since-last-visit-download").click();
        const file = await downloading;
        expect(file.suggestedFilename()).toMatch(/^asterism-since-last-visit-\d{4}-\d{2}-\d{2}\.md$/);
        for (const summary of [copied.replaceAll("\r\n", "\n"), await readFile(await file.path(), "utf8")]) {
          expect(summary).toContain("# 上次造訪後的變化");
          expect(summary).toContain("- [ ] ");
          // No owner/repo anywhere.
          expect(summary).not.toMatch(/[\w-]+\/[\w.-]*[a-z]/i);
        }

        // Closing is not marking: the same recap comes back.
        await page.keyboard.press("Escape");
        await expect(recap).toBeHidden();
        await expect(trigger).toBeFocused();
        recap = await openRecap(page);
        await expect(recap).toHaveAttribute("data-status", "changes");

        await recap.getByTestId("since-last-visit-mark").focus();
        await page.keyboard.press("Enter");
        await expect(recap.getByTestId("since-last-visit-seen")).toHaveText(/已標記/);
        await expect(recap.getByTestId("since-last-visit-done")).toBeFocused();
        await expectFits(page);
        await page.keyboard.press("Enter");
        await expect(recap).toBeHidden();

        await openApp(page);
        recap = await openRecap(page);
        await expect(recap).toHaveAttribute("data-status", "no_changes");
        await expectFits(page);
      });
    });
  }
}

test("opens a project from the recap in the drawer", async ({ page }) => {
  await openRecap(page);
  await page.keyboard.press("Escape");
  await rewindVisit(page);
  const recap = await openRecap(page);
  const item = recap.getByTestId("since-last-visit-item").first();
  const name = (await item.locator("span.block").first().textContent())!;
  await item.getByTestId("since-last-visit-open").click();
  await expect(recap).toBeHidden();
  await expect(page.getByRole("dialog")).toContainText(name.split("/")[1]!, { ignoreCase: true });
});

test("recovers from a broken record", async ({ page }) => {
  await page.evaluate((key) => localStorage.setItem(key, '{"repos":[[1],{"a":'), STORAGE_KEY);
  const recap = await openRecap(page);
  await expect(recap).toHaveAttribute("data-status", "first_visit");
  await expect(recap.getByTestId("since-last-visit-not-saved")).toHaveCount(0);
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("speaks the locale and fits the phone in every state", async ({ page }) => {
      let recap = await openRecap(page);
      await expect(recap).toHaveAttribute("lang", locale);
      await expect(recap.getByTestId("since-last-visit-title")).toHaveText(TITLES[locale]);
      await expectFits(page);
      await page.keyboard.press("Escape");
      await rewindVisit(page);
      recap = await openRecap(page);
      await expectFits(page);
      await unfoldAll(page);
      await expectFits(page);
      await recap.getByTestId("since-last-visit-mark").click();
      await expect(recap.getByTestId("since-last-visit-seen")).not.toBeEmpty();
      await expectFits(page);
    });
  });
}
