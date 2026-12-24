import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The curation habit studio on desktop and phone, in both themes and all five languages. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const TITLES = {
  "zh-TW": "策展習慣工作室",
  "zh-CN": "策展习惯工作室",
  en: "Curation habit studio",
  ja: "キュレーション習慣スタジオ",
  ko: "큐레이션 습관 스튜디오",
} as const;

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
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(page: Page) {
  await settle(page);
  const overflow = await page.getByTestId("curation-habit-studio-modal").evaluate((box) => {
    const root = document.documentElement;
    const rect = box.getBoundingClientRect();
    const scrollers = [box, ...box.querySelectorAll("*")].filter((el) =>
      ["auto", "scroll"].includes(getComputedStyle(el).overflowY),
    );
    return Math.max(
      root.scrollWidth - root.clientWidth,
      -rect.left,
      rect.right - window.innerWidth,
      ...scrollers.map((el) => el.scrollWidth - el.clientWidth),
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
}

async function openStudio(page: Page, query = "weekly goals") {
  await page.keyboard.press("Control+k");
  const palette = page.getByTestId("command-palette");
  await palette.getByRole("combobox").fill(query);
  await page.keyboard.press("Enter");
  const studio = page.getByTestId("curation-habit-studio-modal");
  await expect(studio).toBeVisible();
  return studio;
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("opens from the palette, adjusts goals from the keyboard and exports a redacted summary", async ({
        page,
        context,
      }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const trigger = page.getByTestId(
          width < 768 ? "open-command-palette-mobile" : "open-command-palette",
        );
        await trigger.focus();
        const studio = await openStudio(page);
        await expect(studio).toHaveAttribute("lang", "zh-TW");
        await expect(studio).toHaveAttribute("aria-modal", "true");
        await expect(studio.getByRole("heading", { name: TITLES["zh-TW"] })).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveCount(1);

        await expect(studio.getByRole("progressbar")).toHaveCount(4);
        await expect(studio.getByTestId("curation-habit-studio-history-week")).toHaveCount(6);
        await expect(studio.getByTestId("curation-habit-studio-history-week").last()).toHaveAttribute(
          "data-current",
          "true",
        );
        await expect(studio.getByTestId("curation-habit-studio-empty")).toHaveCount(0);
        await expectFits(page);

        // Keyboard stepper: focus, Enter, Space and persistence.
        const increase = studio.getByTestId("curation-habit-studio-metric-newStars-increase");
        const target = studio.getByTestId("curation-habit-studio-metric-newStars-target");
        await expect(target).toHaveText("5");
        await increase.focus();
        await page.keyboard.press("Enter");
        await expect(target).toHaveText("6");
        await page.keyboard.press("Space");
        await expect(target).toHaveText("7");
        await expect
          .poll(() =>
            page.evaluate(() => localStorage.getItem("asterism:curation-habit-goals")),
          )
          .toContain('"newStars":7');
        const decrease = studio.getByTestId("curation-habit-studio-metric-newStars-decrease");
        await decrease.focus();
        await page.keyboard.press("Enter");
        await expect(target).toHaveText("6");
        await expectFits(page);

        // Copy: localized Markdown, no repository names from the demo library.
        await studio.getByTestId("curation-habit-studio-copy").click();
        await expect(studio.getByTestId("curation-habit-studio-copy-status")).toHaveText(
          "已複製摘要",
        );
        const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll(
          "\r\n",
          "\n",
        );
        expect(copied).toContain("# 策展習慣工作室");
        expect(copied).toContain("本週目標");
        expect(copied).not.toContain("pithings/unkernel");
        expect(copied).not.toContain("demo-explorer");

        // Download: safe filename and the same redacted summary.
        const downloadPromise = page.waitForEvent("download");
        await studio.getByTestId("curation-habit-studio-download").click();
        const file = await downloadPromise;
        expect(file.suggestedFilename()).toMatch(
          /^asterism-curation-habits-\d{4}-\d{2}-\d{2}\.md$/,
        );
        const downloaded = await readFile(await file.path(), "utf8");
        expect(downloaded).toContain("# 策展習慣工作室");
        expect(downloaded).not.toContain("pithings/unkernel");

        await page.keyboard.press("Escape");
        await expect(studio).toBeHidden();
        await expect(trigger).toBeFocused();
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("speaks the locale and fits the phone screen", async ({ page }) => {
      const studio = await openStudio(page);
      await expect(studio).toHaveAttribute("lang", locale);
      await expect(studio.getByTestId("curation-habit-studio-title")).toHaveText(TITLES[locale]);
      await expect(studio.getByRole("progressbar")).toHaveCount(4);
      await expect(studio.getByTestId("curation-habit-studio-history-week")).toHaveCount(6);
      const increase = studio.getByTestId("curation-habit-studio-metric-newStars-increase");
      await expect(increase).toHaveAttribute("aria-label", /weekly|每週|每周|毎週|주간/i);
      await expectFits(page);
      await studio.getByTestId("curation-habit-studio-copy").click();
      await expect(studio.getByTestId("curation-habit-studio-copy-status")).not.toBeEmpty();
    });
  });
}
