import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The daily brief above the Explore list on desktop and phone, in both themes and all five languages. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const TITLES = {
  "zh-TW": "今日策展簡報",
  "zh-CN": "今日策展简报",
  en: "Daily curator brief",
  ja: "今日のキュレーションブリーフ",
  ko: "오늘의 큐레이션 브리핑",
} as const;
const STORAGE_KEY = "asterism:daily-brief:demo";
const LONG_NAME = "some-organization/a-rather-long-repository-name-that-has-to-wrap-on-a-phone";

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
  // One project half read and one that waits, both with a private goal.
  await page.addInitScript((longName) => {
    if (localStorage.getItem("asterism:reading-queue")) return;
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    localStorage.setItem(
      "asterism:reading-queue",
      JSON.stringify([
        { fullName: "sharkdp/bat", status: "reading", goalNote: "private goal", addedAt: ago(12), updatedAt: ago(6) },
        { fullName: longName, status: "queued", goalNote: "private goal", addedAt: ago(9), updatedAt: ago(9) },
      ]),
    );
  }, LONG_NAME);
  await openApp(page);
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  // A phone keeps the tools behind "more".
  if (page.viewportSize()!.width < 768) await page.getByTestId("explore-more-button").click();
}

async function openBrief(page: Page) {
  await page.getByTestId("daily-brief-toggle").click();
  const card = page.getByTestId("daily-brief-card");
  await expect(card).toBeVisible();
  return card;
}

/** The page does not scroll sideways, and nothing sticks out of the card. */
async function expectFits(page: Page) {
  const overflow = await page.getByTestId("daily-brief-card").evaluate((card) => {
    const root = document.documentElement;
    const main = card.closest("main, .explore-sheet")!;
    const rect = card.getBoundingClientRect();
    const right = [...card.querySelectorAll("*:not(.sr-only)")].map((el) => el.getBoundingClientRect().right);
    return Math.max(
      root.scrollWidth - root.clientWidth,
      main.scrollWidth - main.clientWidth,
      -rect.left,
      rect.right - window.innerWidth,
      ...right.map((edge) => edge - rect.right),
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
}

/** Text against the first solid background behind it, as WCAG counts it. */
async function lowContrast(page: Page) {
  return page.getByTestId("daily-brief-card").evaluate((card) => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const paint = (colors: string[]) => {
      canvas.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
      }
      return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const low: string[] = [];
    for (const el of card.querySelectorAll<HTMLElement>("*")) {
      const own = [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
      if (!own) continue;
      const layers: string[] = [];
      for (let node: HTMLElement | null = el; node; node = node.parentElement) {
        layers.unshift(getComputedStyle(node).backgroundColor);
      }
      const back = paint(layers);
      const front = paint([...layers, getComputedStyle(el).color]);
      const [dark, light] = [luminance(back), luminance(front)].sort((a, b) => a - b);
      const ratio = (light! + 0.05) / (dark! + 0.05);
      if (ratio < 4.5) low.push(`${ratio.toFixed(2)} ${el.textContent!.trim().slice(0, 40)}`);
    }
    return low;
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme, reducedMotion: "reduce" });

      test("plans the day, exports it without names and remembers that it is done", async ({ page, context }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const toggle = page.getByTestId("daily-brief-toggle");
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(page.getByTestId("daily-brief-card")).toHaveCount(0);

        // The keyboard opens it, and the line stays where it is.
        await toggle.focus();
        const before = (await toggle.boundingBox())!;
        await page.keyboard.press("Enter");
        const card = page.getByTestId("daily-brief-card");
        await expect(card).toBeVisible();
        await expect(toggle).toBeFocused();
        expect((await toggle.boundingBox())!.y).toBeCloseTo(before.y, 0);
        await expect(card).toHaveAttribute("lang", "zh-TW");
        await expect(card.getByRole("heading", { name: TITLES["zh-TW"] })).toBeVisible();
        const today = await page.evaluate(() => {
          const now = new Date();
          return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
        });
        await expect(card.getByTestId("daily-brief-date")).toHaveAttribute("datetime", today);
        await expect(card.getByTestId("daily-brief-action")).toHaveCount(3);
        await expect(card.getByTestId("daily-brief-action").first()).toHaveAttribute("data-kind", "review");
        await expect(card.getByTestId("daily-brief-action").nth(1)).toContainText(LONG_NAME);
        await expect(card.getByTestId("daily-brief-queue")).toHaveText("1 個閱讀中，1 個待讀");
        await expectFits(page);
        expect(await lowContrast(page)).toEqual([]);

        // Every button is reached with Tab, in reading order.
        await page.keyboard.press("Tab");
        await expect(card.getByTestId("daily-brief-open").first()).toBeFocused();

        await card.getByTestId("daily-brief-copy").click();
        await expect(card.getByTestId("daily-brief-message")).toContainText("已複製摘要");
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        const downloading = page.waitForEvent("download");
        await card.getByTestId("daily-brief-download").click();
        const file = await downloading;
        expect(file.suggestedFilename()).toBe(`asterism-daily-brief-${today}.md`);
        for (const summary of [copied.replaceAll("\r\n", "\n"), await readFile(await file.path(), "utf8")]) {
          expect(summary).toContain(`# ${TITLES["zh-TW"]}`);
          expect(summary.match(/^- \[ \] /gm)).toHaveLength(3);
          // No owner/repo and no goal anywhere.
          expect(summary).not.toMatch(/[\w-]+\/[\w.-]+|private/);
        }
        await expectFits(page);

        const done = card.getByTestId("daily-brief-done");
        await done.focus();
        await page.keyboard.press("Enter");
        await expect(card).toHaveAttribute("data-done", "true");
        await expect(card.getByTestId("daily-brief-state")).toContainText("今天的簡報完成了");
        await expect(card.getByTestId("daily-brief-actions")).toHaveCount(0);
        await expect(done).toBeFocused();
        await expectFits(page);
        expect(await lowContrast(page)).toEqual([]);

        await openApp(page);
        await expect(toggle).toContainText("今天已完成");
        await openBrief(page);
        await expect(card).toHaveAttribute("data-done", "true");
        await done.click();
        await expect(card.getByTestId("daily-brief-action")).toHaveCount(3);
        await toggle.click();
        await expect(card).toHaveCount(0);
      });
    });
  }
}

test("opens a saved project in the drawer, and one that is only queued on GitHub", async ({ page }) => {
  const card = await openBrief(page);
  await page.evaluate(() => {
    window.open = (url) => {
      document.documentElement.dataset.opened = String(url);
      return null;
    };
  });
  await card.getByRole("button", { name: `開啟 ${LONG_NAME}` }).click();
  await expect(page.locator("html")).toHaveAttribute("data-opened", `https://github.com/${LONG_NAME}`);
  const saved = card.getByTestId("daily-brief-revisit").getByRole("button");
  const name = (await saved.getAttribute("aria-label"))!.split("/")[1]!;
  await saved.click();
  await expect(page.getByRole("dialog")).toContainText(name);
});

test("yesterday's mark, broken data and another library do not finish today", async ({ page }) => {
  for (const payload of ['{"version":1,"done":["2020-01-01"]}', '{"done":[{"a":', "7"]) {
    await page.evaluate(([key, text]) => {
      localStorage.setItem(key!, text!);
      localStorage.setItem("asterism:daily-brief:live-ann", JSON.stringify({ version: 1, done: ["2026-12-25"] }));
    }, [STORAGE_KEY, payload]);
    await openApp(page);
    await expect(await openBrief(page)).toHaveAttribute("data-done", "false");
  }
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("speaks the locale and fits the phone in every state", async ({ page }) => {
      const card = await openBrief(page);
      await expect(card).toHaveAttribute("lang", locale);
      await expect(card.getByRole("heading", { level: 2 })).toHaveText(TITLES[locale]);
      await expectFits(page);
      await card.getByTestId("daily-brief-download").click();
      await expect(card.getByTestId("daily-brief-message")).not.toBeEmpty();
      await expectFits(page);
      await card.getByTestId("daily-brief-done").click();
      await expect(card).toHaveAttribute("data-done", "true");
      await expectFits(page);
    });
  });
}
