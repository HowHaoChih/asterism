import { expect, test, type Page } from "@playwright/test";

/** Spaced review in the reading queue: desktop and phone, both themes, all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const NOW = "2026-12-24T09:00:00Z";
const LONG = "an-organisation-with-a-long-name-here/a-repository-name-that-does-not-fit-on-any-phone-at-all";
const QUEUE = [
  { fullName: "stablyai/orca", addedAt: "2026-12-23T08:00:00Z", goalNote: "" },
  { fullName: "slavingia/mote", addedAt: "2026-12-01T08:00:00Z", goalNote: "How does it store its full-text index?" },
  { fullName: LONG, addedAt: "2026-12-20T08:00:00Z", goalNote: "x".repeat(200) },
  { fullName: "modelcontextprotocol/inspector", addedAt: NOW, goalNote: "" },
];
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

async function openQueue(page: Page) {
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("reading queue");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("spaced-review-toggle")).toBeVisible();
}

async function start(page: Page) {
  await page.addInitScript((queue) => {
    if (localStorage.getItem("asterism:reading-queue")) return;
    const items = queue.map((item) => ({ ...item, status: "queued", updatedAt: item.addedAt }));
    localStorage.setItem("asterism:reading-queue", JSON.stringify(items));
  }, QUEUE);
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await openQueue(page);
}

/** Nothing scrolls sideways, and nothing visible in the section is wider than the section. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("reading-queue-drawer").evaluate((drawer) => {
    const section = drawer.querySelector('[data-testid="spaced-review-section"]')!;
    const { left, right } = section.getBoundingClientRect();
    const scrolling = [document.documentElement, drawer, section, section.parentElement!];
    return {
      scroll: Math.max(...scrolling.map((el) => el.scrollWidth - el.clientWidth)),
      outside: [...section.querySelectorAll("*")]
        .filter((el) => el.getClientRects().length > 0 && !el.closest(".sr-only"))
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
      // A label may only be cut where it says so with an ellipsis.
      clipped: [...section.querySelectorAll("button")]
        .filter((el) => !el.querySelector(".truncate") && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent),
    };
  });
  expect(wide).toEqual({ scroll: 0, outside: [], clipped: [] });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("review from the keyboard, undo, snooze, and come back later", async ({ page }) => {
        await start(page);
        const toggle = page.getByTestId("spaced-review-toggle");
        const cards = page.getByTestId("spaced-review-card");
        const status = page.getByTestId("spaced-review-status");
        await expect(toggle).toHaveAccessibleName("間隔複習 3 個到期 · 2 個逾期");
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expectFits(page);

        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(cards).toHaveCount(3);
        await expect(cards.first()).toHaveAttribute("data-fullname", "slavingia/mote");
        await expect(cards.first()).toContainText("How does it store its full-text index?");
        await expectFits(page);

        // Tab: name, GitHub link, then the four grades.
        for (let i = 0; i < 5; i += 1) await page.keyboard.press("Tab");
        await expect(cards.first().locator('[data-grade="good"]')).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(cards).toHaveCount(2);
        await expect(status).toContainText("slavingia/mote 下次複習：12月27日");
        await expect(cards.first().locator("[data-review-open]")).toBeFocused();
        await expectFits(page);

        await page.getByTestId("spaced-review-undo").click();
        await expect(cards).toHaveCount(3);
        await expect(cards.first().locator("[data-review-open]")).toBeFocused();

        await cards.first().locator('[data-grade="easy"]').click();
        await cards.first().getByTestId("spaced-review-snooze").click();
        await cards.first().locator('[data-grade="again"]').click();
        await expect(page.getByTestId("spaced-review-empty")).toContainText("今天沒有要複習的專案。");
        await expect(toggle).toBeFocused();
        await expect(page.getByTestId("reading-queue-item")).toHaveCount(QUEUE.length);
        await page.getByTestId("spaced-review-upcoming").locator("summary").click();
        await expectFits(page);

        // The next day after a reload: the new project and the forgotten one are back.
        await page.clock.setFixedTime(new Date("2026-12-25T09:00:00Z"));
        await page.reload();
        await expect(page.getByTestId("repo-row").first()).toBeVisible();
        await openQueue(page);
        await expect(toggle).toHaveAccessibleName("間隔複習 2 個到期");
        await toggle.click();
        await expect(cards.first()).toHaveAttribute("data-fullname", "stablyai/orca");
        await cards.first().locator("[data-review-open]").click();
        await expect(page.getByTestId("triage-drawer")).toBeVisible();
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
  test.describe(`390px ${locale}`, () => {
    test.use({
      viewport: { width: 390, height: 844 },
      locale,
      hasTouch: true,
      permissions: ["clipboard-read", "clipboard-write"],
    });

    test("fits, and copies names and dates only", async ({ page }) => {
      await start(page);
      await page.getByTestId("spaced-review-toggle").click();
      await expect(page.getByTestId("spaced-review-section")).toHaveAttribute("lang", locale);
      // The longest intervals have the widest buttons.
      await page.evaluate(() => {
        const review = { fullName: "slavingia/mote", lastReviewedAt: "2026-08-20T08:00:00Z", reviewCount: 9, level: 6, dueOn: "2026-12-18" };
        localStorage.setItem("asterism:spaced-review", JSON.stringify({ version: 1, reviews: [review] }));
        window.dispatchEvent(new StorageEvent("storage", { key: "asterism:spaced-review" }));
      });
      await expect(page.locator('[data-fullname="slavingia/mote"] [data-grade="good"]').first()).toContainText("120");
      await expectFits(page);
      await page.getByTestId("spaced-review-list").locator('[data-grade="hard"]').first().click();
      await expectFits(page);

      await page.getByTestId("spaced-review-copy").click();
      await expect(page.getByTestId("spaced-review-copy-status")).not.toBeEmpty();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toContain("https://github.com/stablyai/orca");
      expect(copied).not.toMatch(/full-text|xxxx/);
      await expectFits(page);
    });
  });
}
