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
const STEPS = ["focus", "review", "notes", "stale", "risk", "wrap"] as const;
/** The newest star of the demo library, which is the "now" of its week. */
const DEMO_NOW = "2026-12-17T13:29:38Z";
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
  // Queued well before the week the demo library was recorded in, so its first review is overdue.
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
        // The dialog moves while it opens; the button has its place once that is over.
        await wizard.evaluate((box) => Promise.all(box.getAnimations().map((animation) => animation.finished)));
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

/** Five projects of the reading queue, seen from the last day of the demo library. */
const REVIEWS = [
  { fullName: "acme/a-rather-long-repository-name-that-has-to-wrap-on-a-phone", dueOn: "2026-12-07" },
  { fullName: "acme/late", dueOn: "2026-12-16" },
  { fullName: "acme/today", dueOn: "2026-12-17" },
  { fullName: "acme/later-this-week", dueOn: "2026-12-20" },
  { fullName: "acme/snoozed-until-january", dueOn: "2027-01-04" },
];
const DUE_COUNTS = {
  "zh-TW": "2 個已逾期，1 個今天到期，1 個本週稍後到期",
  "zh-CN": "2 个已逾期，1 个今天到期，1 个本周稍后到期",
  en: "2 overdue, 1 due today, 1 due later this week",
  ja: "期限切れ 2 件、今日が期限 1 件、今週これから 1 件",
  ko: "기한 지남 2개, 오늘 복습 1개, 이번 주 남은 복습 1개",
} as const;

async function startWithReviews(page: Page) {
  await page.addInitScript((reviews) => {
    if (localStorage.getItem("asterism:spaced-review")) return;
    const date = "2026-11-20T00:00:00.000Z";
    const queue = reviews.map(({ fullName }) => ({ fullName, status: "queued", goalNote: "secret goal", addedAt: date, updatedAt: date }));
    const records = reviews.map((review) => ({ ...review, lastReviewedAt: "2026-12-01T08:00:00.000Z", reviewCount: 1, confidence: "good", level: 1, streak: 1 }));
    localStorage.setItem("asterism:reading-queue", JSON.stringify(queue));
    localStorage.setItem("asterism:spaced-review", JSON.stringify({ version: 1, reviews: records }));
  }, REVIEWS);
  await page.clock.setFixedTime(new Date(DEMO_NOW));
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`spaced reviews, ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme, timezoneId: "UTC" });

      test("shows what is due, and a grade in the reading queue completes it", async ({ page }) => {
        await startWithReviews(page);
        const wizard = await openWizard(page);
        const rows = wizard.getByTestId("weekly-review-action");
        await wizard.getByTestId("weekly-review-step-review").click();
        await expect(wizard.getByTestId("weekly-review-due-counts")).toHaveText(DUE_COUNTS["zh-TW"]);
        await expect(rows).toHaveCount(4);
        await expect(rows.nth(0)).toContainText("逾期 10 天 · 上次複習 2026-12-01");
        await expect(rows.nth(1)).toContainText("逾期 1 天");
        await expect(rows.nth(2)).toContainText("今天到期");
        await expect(rows.nth(3)).toContainText("2026-12-20 到期");
        // The schedule covers the whole queue: no second question about the same projects.
        await expect(wizard.getByTestId("weekly-review-step-queue")).toHaveCount(0);
        await expect(wizard).not.toContainText("snoozed-until-january");
        await expectFits(page);

        await page.keyboard.press("Escape");
        await page.keyboard.press("Control+k");
        await page.getByTestId("command-palette").getByRole("combobox").fill("reading queue");
        await page.keyboard.press("Enter");
        await page.getByTestId("spaced-review-toggle").click();
        await page.locator('[data-fullname="acme/late"] [data-grade="good"]').click();
        await expect(page.locator('[data-fullname="acme/late"] [data-grade="good"]')).toHaveCount(0);
        await page.keyboard.press("Escape");

        // Back on the same step, with the graded project done.
        await openWizard(page);
        await expect(wizard.getByTestId("weekly-review-panel-review")).toBeVisible();
        await expect(rows).toHaveCount(4);
        await expect(rows.nth(1)).toHaveAttribute("data-resolved", "true");
        await expect(rows.nth(1).getByRole("checkbox")).toBeChecked();
        await expect(wizard.getByTestId("weekly-review-due-counts")).toHaveText(
          "1 個已逾期，1 個今天到期，1 個本週稍後到期",
        );
        await expectFits(page);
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
    test.use({ viewport: { width: 390, height: 844 }, locale, timezoneId: "UTC" });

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

    test("names what is due in the wizard and in the redacted summary", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await startWithReviews(page);
      const wizard = await openWizard(page);
      await wizard.getByTestId("weekly-review-step-review").click();
      await expect(wizard.getByTestId("weekly-review-due-counts")).toHaveText(DUE_COUNTS[locale]);
      await expectFits(page);
      const title = await wizard.getByTestId("weekly-review-heading").innerText();
      await wizard.getByTestId("weekly-review-step-wrap").click();
      await wizard.getByTestId("weekly-review-copy").click();
      await expect(wizard.getByTestId("weekly-review-export-status")).not.toBeEmpty();
      const summary = await page.evaluate(() => navigator.clipboard.readText());
      expect(summary).toContain(`## ${title}`);
      expect(summary).toContain(`- ${DUE_COUNTS[locale]}`);
      expect(summary).not.toMatch(/acme|secret/);
    });
  });
}
