import { expect, test, type Page } from "@playwright/test";

/** The reading log in the reading queue: desktop and phone, both themes, all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const NOW = "2026-12-24T09:00:00Z";
const LONG = "an-organisation-with-a-long-name-here/a-repository-name-that-does-not-fit-on-any-phone-at-all";
const QUEUE = ["stablyai/orca", "slavingia/mote", "modelcontextprotocol/inspector"];
let pageErrors: string[] = [];

const session = (startedAt: string, minutes: number, extra: object = {}) => ({
  startedAt,
  endedAt: new Date(Date.parse(startedAt) + minutes * 60_000).toISOString(),
  mode: "focus",
  ...extra,
});
/** Long numbers and long names, to fill every line. */
const SESSIONS = [
  session("2026-12-24T01:00:00Z", 395, { plannedMinutes: 455, notesCount: 12, repos: [LONG, "stablyai/orca"] }),
  session("2026-12-23T01:00:00Z", 125, { repos: ["slavingia/mote"] }),
  session("2026-12-23T04:00:00Z", 45, { mode: "break" }),
  session("2026-12-22T01:00:00Z", 25),
  session("2026-12-20T01:00:00Z", 61),
];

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
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("reading queue");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("reading-log-toggle")).toBeVisible();
}

async function start(page: Page, sessions: object[] = []) {
  await page.addInitScript(
    ({ names, now, log }) => {
      if (localStorage.getItem("asterism:reading-queue")) return;
      const items = names.map((fullName) => ({ fullName, status: "queued", goalNote: "", addedAt: now, updatedAt: now }));
      localStorage.setItem("asterism:reading-queue", JSON.stringify(items));
      if (log.length > 0) {
        localStorage.setItem("asterism:reading-sessions", JSON.stringify({ version: 1, sessions: log }));
      }
    },
    { names: QUEUE, now: NOW, log: sessions },
  );
  await page.goto("/");
  await openQueue(page);
}

/** Nothing scrolls sideways, and nothing visible in the section is wider than the section. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("reading-queue-drawer").evaluate((drawer) => {
    const section = drawer.querySelector('[data-testid="reading-log"]')!;
    const { left, right } = section.getBoundingClientRect();
    const scrolling = [document.documentElement, drawer, section, section.parentElement!];
    return {
      scroll: Math.max(...scrolling.map((el) => el.scrollWidth - el.clientWidth)),
      outside: [...section.querySelectorAll("*")]
        .filter((el) => el.getClientRects().length > 0)
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
      // Text may only be cut where it says so with an ellipsis.
      clipped: [...section.querySelectorAll("button, dt, dd, li span")]
        .filter((el) => !el.matches(".truncate") && !el.querySelector(".truncate"))
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline")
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

      test("a focus block and a break reach the log and survive a reload", async ({ page }) => {
        await page.clock.install({ time: new Date(NOW) });
        await start(page);
        const toggle = page.getByTestId("reading-log-toggle");
        await expect(toggle).toHaveAccessibleName("閱讀紀錄 還沒有紀錄");

        // From the keyboard: open the empty log and fold it again.
        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(page.getByTestId("reading-log-empty")).toContainText("還沒有專注紀錄。");
        await expectFits(page);
        await page.keyboard.press("Space");
        await expect(toggle).toHaveAttribute("aria-expanded", "false");

        await page.getByTestId("reading-queue-focus-session").click();
        await page.locator('[data-budget="90"]').click();
        const timer = page.getByTestId("focus-timer");
        const primary = page.getByTestId("focus-timer-primary");
        await primary.click();
        await page.clock.fastForward("45:00");
        await expect(timer).toHaveAttribute("data-phase", "short_break");
        await primary.click();
        await page.clock.fastForward("05:01");
        await expect(timer).toHaveAttribute("data-phase", "focus");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("focus-session-planner-modal")).toHaveCount(0);

        await expect(toggle).toContainText(/最近 7 天 · \d+ 分鐘/);
        await toggle.click();
        await expect(page.getByTestId("reading-log-session")).toHaveCount(1);
        await expect(page.locator('[data-stat="streak"]')).toContainText("1 天");
        await expect(page.locator('[data-stat="ratio"]')).toContainText("休息 5 分鐘");
        await expectFits(page);

        await page.reload();
        await openQueue(page);
        await toggle.click();
        await expect(page.getByTestId("reading-log-session")).toHaveCount(1);
        await expect(page.locator('[data-stat="focus"]')).toContainText("1 次");
      });

      test("the bars follow the numbers and can be seen", async ({ page }) => {
        await page.clock.setFixedTime(new Date(NOW));
        await start(page, SESSIONS);
        await page.getByTestId("reading-log-toggle").click();
        const bars = page.getByTestId("reading-log-days").locator("[data-bar]");
        await expect(bars).toHaveCount(7);
        const widths = await bars.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
        const [longest] = widths.slice(-1);
        expect(longest).toBeGreaterThan(80);
        expect(widths[0]).toBe(0);
        expect(Math.abs(widths[5]! - (longest! * 125) / 395)).toBeLessThanOrEqual(1);
        const [bar, surface] = await bars.last().evaluate((el) => [
          getComputedStyle(el).backgroundColor,
          getComputedStyle(el.closest("section")!).backgroundColor,
        ]);
        expect(bar).not.toBe(surface);
        await expectFits(page);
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

    test("fits, and shares no project name", async ({ page }) => {
      await page.clock.setFixedTime(new Date(NOW));
      await start(page, SESSIONS);
      await expectFits(page);
      await page.getByTestId("reading-log-toggle").click();
      await expect(page.getByTestId("reading-log")).toHaveAttribute("lang", locale);
      await expect(page.getByTestId("reading-log-session")).toHaveCount(4);
      await expectFits(page);

      await page.getByTestId("reading-log-copy").click();
      await expect(page.getByTestId("reading-log-status")).not.toBeEmpty();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toContain("2026-12-24");
      expect(copied).not.toMatch(/orca|mote|organisation/);
      await expectFits(page);

      const download = page.waitForEvent("download");
      await page.getByTestId("reading-log-download").click();
      expect((await download).suggestedFilename()).toBe("asterism-reading-log-2026-12-24.md");
    });
  });
}
