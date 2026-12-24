import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The weekly review wizard on desktop and phone, in both themes and all five languages. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const TITLES = {
  "zh-TW": "每週回顧精靈",
  "zh-CN": "每周回顾向导",
  en: "Weekly review wizard",
  ja: "週次レビューウィザード",
  ko: "주간 리뷰 마법사",
} as const;
const STEPS = ["focus", "queue", "notes", "stale", "risk", "wrap"] as const;
const STORAGE_KEY = "asterism:weekly-review:demo";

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
  // Queued well before the week the demo library was recorded in.
  await page.addInitScript(() => {
    if (localStorage.getItem("asterism:reading-queue")) return;
    const date = "2026-11-20T00:00:00.000Z";
    localStorage.setItem(
      "asterism:reading-queue",
      JSON.stringify([
        { fullName: "acme/a-rather-long-repository-name-that-has-to-wrap-on-a-phone", status: "queued", goalNote: "secret goal", addedAt: date, updatedAt: date },
      ]),
    );
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(page: Page) {
  const overflow = await page.getByTestId("weekly-review-modal").evaluate((box) => {
    const root = document.documentElement;
    const rect = box.getBoundingClientRect();
    const scrollers = [box, ...box.querySelectorAll("*")].filter((el) =>
      ["auto", "scroll"].includes(getComputedStyle(el).overflowY),
    );
    return Math.max(
      root.scrollWidth - root.clientWidth,
      -rect.left,
      rect.right - window.innerWidth,
      -rect.top,
      rect.bottom - window.innerHeight,
      ...scrollers.map((el) => el.scrollWidth - el.clientWidth),
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
}

async function openWizard(page: Page) {
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("weekly review");
  await page.keyboard.press("Enter");
  const wizard = page.getByTestId("weekly-review-modal");
  await expect(wizard).toBeVisible();
  return wizard;
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("walks through the week from the keyboard and exports a redacted summary", async ({
        page,
        context,
      }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const trigger = page.getByTestId(
          width < 768 ? "open-command-palette-mobile" : "open-command-palette",
        );
        await trigger.focus();
        const wizard = await openWizard(page);
        await expect(wizard).toHaveAttribute("lang", "zh-TW");
        await expect(wizard.getByRole("heading", { name: TITLES["zh-TW"] })).toBeVisible();
        await expect(wizard.getByTestId("weekly-review-week")).toHaveText("2026-W51");
        await expectFits(page);

        // Check the first focus action with the keyboard.
        const box = wizard.getByRole("checkbox").first();
        await box.focus();
        await page.keyboard.press("Space");
        await expect(box).toBeChecked();
        const checked = await wizard.getByTestId("weekly-review-action").first().getAttribute("data-action-id");
        await expect
          .poll(() => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))
          .toContain(`"done":["${checked}"]`);

        // Next, step by step; the heading of the new step takes the focus.
        const next = wizard.getByTestId("weekly-review-next");
        const nextTop = (await next.boundingBox())!.y;
        for (const step of STEPS.slice(1)) {
          await next.focus();
          await page.keyboard.press("Enter");
          await expect(wizard.getByTestId(`weekly-review-panel-${step}`)).toBeVisible();
          await expect(wizard.getByTestId("weekly-review-heading")).toBeFocused();
          expect((await next.boundingBox())!.y).toBeCloseTo(nextTop, 0);
          await expectFits(page);
        }

        // Arrow keys on the steps.
        await wizard.getByTestId("weekly-review-step-wrap").focus();
        await page.keyboard.press("Home");
        await expect(wizard.getByTestId("weekly-review-panel-focus")).toBeVisible();
        await page.keyboard.press("End");
        await expect(wizard.getByTestId("weekly-review-panel-wrap")).toBeVisible();

        await wizard.getByTestId("weekly-review-copy").click();
        await expect(wizard.getByTestId("weekly-review-export-status")).toHaveText("已複製摘要");
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        const downloading = page.waitForEvent("download");
        await wizard.getByTestId("weekly-review-download").click();
        const file = await downloading;
        expect(file.suggestedFilename()).toBe("asterism-weekly-review-2026-W51.md");
        const downloaded = await readFile(await file.path(), "utf8");
        for (const summary of [copied.replaceAll("\r\n", "\n"), downloaded]) {
          expect(summary).toContain("# 每週回顧計畫");
          expect(summary).toContain("- [x] ");
          // No owner/repo anywhere, and nothing the reader wrote.
          expect(summary).not.toMatch(/[\w-]+\/[\w.-]*[a-z]/i);
          expect(summary).not.toContain("secret");
        }

        // The step and the check mark survive a reload.
        await page.keyboard.press("Escape");
        await expect(wizard).toBeHidden();
        await expect(trigger).toBeFocused();
        await page.reload();
        await expect(page.getByTestId("repo-row").first()).toBeVisible();
        await openWizard(page);
        await expect(wizard.getByTestId("weekly-review-panel-wrap")).toBeVisible();
        await wizard.getByTestId("weekly-review-step-focus").click();
        await expect(wizard.getByRole("checkbox").first()).toBeChecked();
      });
    });
  }
}

test("opens a project from the plan in the drawer", async ({ page }) => {
  const wizard = await openWizard(page);
  await wizard.getByTestId("weekly-review-step-notes").click();
  const row = wizard.getByTestId("weekly-review-action").first();
  const name = (await row.getAttribute("data-action-id"))!.replace(/^\w+:/, "");
  await row.getByTestId("weekly-review-open").click();
  await expect(wizard).toBeHidden();
  await expect(page.getByRole("dialog")).toContainText(name.split("/")[1]!, { ignoreCase: true });
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("speaks the locale and fits the phone on every step", async ({ page }) => {
      const wizard = await openWizard(page);
      await expect(wizard).toHaveAttribute("lang", locale);
      await expect(wizard.getByTestId("weekly-review-title")).toHaveText(TITLES[locale]);
      for (const step of STEPS) {
        await wizard.getByTestId(`weekly-review-step-${step}`).click();
        await expect(wizard.getByTestId(`weekly-review-panel-${step}`)).toBeVisible();
        await expectFits(page);
        // Every short step name fits its column.
        const cut = await wizard.getByRole("navigation").evaluate((nav) =>
          [...nav.querySelectorAll("button > span:not(.sr-only)")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
        );
        expect(cut).toEqual([]);
      }
    });
  });
}
