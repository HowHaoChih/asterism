import { expect, test, type Locator, type Page } from "@playwright/test";

/** A focus session with breaks on desktop and phone, in both themes, offline, on a set clock. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const QUEUE = ["stablyai/orca", "slavingia/mote", "modelcontextprotocol/inspector"];
const OPEN_QUEUE = { "zh-TW": "時間盒排程", "zh-CN": "时间盒排程", en: "Focus session", ja: "集中セッション", ko: "집중 세션" };

async function openQueue(page: Page) {
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("reading queue");
  await page.keyboard.press("Enter");
  return page.getByTestId("reading-queue-drawer");
}

/** Opens the planner with a queue whose plan is at least two focus blocks long. */
async function openPlanner(page: Page, locale: keyof typeof OPEN_QUEUE = "zh-TW") {
  await page.clock.install({ time: new Date("2026-12-24T09:00:00Z") });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  const drawer = await openQueue(page);
  for (const name of QUEUE) {
    await drawer.getByTestId("reading-queue-add").getByRole("combobox").fill(name);
    await page.keyboard.press("Enter");
  }
  await expect(drawer.getByTestId("reading-queue-item")).toHaveCount(QUEUE.length);
  await drawer.getByRole("button", { name: OPEN_QUEUE[locale] }).click();
  const dialog = page.getByTestId("focus-session-planner-modal");
  await dialog.locator('[data-budget="90"]').click();
  return dialog;
}

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(box: Locator) {
  const overflow = await box.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
    const root = document.documentElement;
    const rect = el.getBoundingClientRect();
    return Math.max(
      root.scrollWidth - root.clientWidth,
      -rect.left,
      rect.right - window.innerWidth,
      ...[el, ...el.querySelectorAll('[data-testid="focus-timer"], .overflow-y-auto')].map(
        (part) => part.scrollWidth - part.clientWidth,
      ),
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
}

const seconds = (clock: string | null) => {
  const [minutes, rest] = clock!.split(":").map(Number);
  return minutes! * 60 + rest!;
};

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("run a focus block, a break and an early finish", async ({ page }) => {
        const dialog = await openPlanner(page);
        const timer = dialog.getByTestId("focus-timer");
        const clock = timer.getByTestId("focus-timer-clock");
        const primary = timer.getByTestId("focus-timer-primary");
        await expect(timer).toHaveAttribute("data-status", "idle");
        await expectFits(dialog);

        // From the keyboard: start, then pause.
        await primary.focus();
        await page.keyboard.press("Enter");
        await expect(timer).toHaveAttribute("data-status", "running");
        await page.clock.fastForward("05:00");
        await page.keyboard.press("Space");
        await expect(timer).toHaveAttribute("data-status", "paused");
        await expect(primary).toBeFocused();
        await expect(primary).toHaveText("繼續");
        const paused = await clock.textContent();
        await page.clock.fastForward("30:00");
        await expect(clock).toHaveText(paused!);
        await expectFits(dialog);

        // The block ends while a project is open; the notice says so.
        await primary.click();
        await timer.getByTestId("focus-timer-current").click();
        await expect(page.getByTestId("triage-drawer")).toBeVisible();
        await page.clock.fastForward((seconds(paused) + 1) * 1000);
        await expect(page.getByText(/^第 1 \/ \d 個專注時段結束。短休息，5 分鐘，準備開始。$/)).toBeVisible();
        await page.keyboard.press("Escape");

        const drawer = await openQueue(page);
        await expect(drawer.getByTestId("reading-queue-focus-clock")).toHaveText("5:00");
        await drawer.getByTestId("reading-queue-focus-session").click();
        await expect(timer).toHaveAttribute("data-phase", "short_break");
        await expect(timer).toBeInViewport({ ratio: 0.9 });
        await expectFits(dialog);
        await primary.click();
        await page.clock.fastForward("05:01");
        await expect(timer).toHaveAttribute("data-phase", "focus");
        await expect(timer.getByTestId("focus-timer-status")).toContainText("短休息結束。");

        await primary.click();
        await page.clock.fastForward("02:00");
        await timer.getByTestId("focus-timer-reset").click();
        await expect(timer).toHaveAttribute("data-status", "ready");
        await timer.getByTestId("focus-timer-skip").click();
        await timer.getByTestId("focus-timer-finish").click();
        await expect(timer.getByTestId("focus-timer-summary")).toContainText(/完成時段1 \/ \d/);
        await expect(primary).toBeFocused();
        await expectFits(dialog);
        await primary.click();
        await expect(timer).toHaveAttribute("data-status", "idle");
      });
    });
  }
}

for (const locale of ["zh-CN", "en", "ja", "ko"] as const) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("the running timer fits", async ({ page }) => {
      const dialog = await openPlanner(page, locale);
      await dialog.getByTestId("focus-timer-primary").click();
      await expect(dialog.getByTestId("focus-timer")).toHaveAttribute("data-status", "running");
      await expectFits(dialog);
      await dialog.getByTestId("focus-timer-finish").click();
      await expectFits(dialog);
    });
  });
}

test.describe("reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("nothing in the running timer moves", async ({ page }) => {
    const dialog = await openPlanner(page);
    await dialog.getByTestId("focus-timer-primary").click();
    // The shared button styles cut their transitions to 0.01ms.
    const longest = await dialog
      .getByTestId("focus-timer")
      .evaluate((el) =>
        Math.max(0, ...el.getAnimations({ subtree: true }).map((a) => Number(a.effect?.getTiming().duration))),
      );
    expect(longest).toBeLessThan(1);
  });
});
