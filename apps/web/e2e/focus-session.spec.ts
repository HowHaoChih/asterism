import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The focus session planner on desktop and phone, in both themes, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const QUEUE = ["stablyai/orca", "slavingia/mote", "modelcontextprotocol/inspector"];

async function openPlanner(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("reading queue");
  await page.keyboard.press("Enter");
  const drawer = page.getByTestId("reading-queue-drawer");
  for (const name of QUEUE) {
    await drawer.getByLabel("加入專案").fill(name);
    await page.keyboard.press("Enter");
  }
  await expect(drawer.getByTestId("reading-queue-item")).toHaveCount(QUEUE.length);
  await expectFits(page, "reading-queue-drawer");
  await drawer.getByRole("button", { name: "時間盒排程" }).click();
  return page.getByTestId("focus-session-planner-modal");
}

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(page: Page, testId: string) {
  const overflow = await page.getByTestId(testId).evaluate(async (box) => {
    await Promise.all(box.getAnimations().map((animation) => animation.finished));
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

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("plan a session, export it and start the first project", async ({ page }) => {
        const dialog = await openPlanner(page);
        for (const minutes of [15, 30, 45, 60, 90, 120]) {
          await dialog.getByRole("button", { name: `${minutes} 分鐘`, exact: true }).click();
          await expectFits(page, "focus-session-planner-modal");
        }
        for (const mode of ["quick_wins", "deep_dive", "fresh_releases", "balanced"]) {
          await dialog.locator(`[data-mode="${mode}"]`).click();
          await expect(dialog.getByTestId("focus-session-item").first()).toBeVisible();
          await expectFits(page, "focus-session-planner-modal");
        }
        const download = page.waitForEvent("download");
        await dialog.getByTestId("focus-session-download").click();
        const file = await download;
        expect(file.suggestedFilename()).toBe("asterism-focus-balanced-120m.md");
        const plan = await readFile(await file.path(), "utf8");
        expect(plan).toMatch(/^# 專注研讀計畫/);
        expect(plan).toContain("https://github.com/");

        const first = await dialog.getByTestId("focus-session-item").first().getAttribute("data-fullname");
        await dialog.getByTestId("focus-session-start-first").click();
        await expect(page.getByTestId("triage-drawer")).toHaveAttribute("data-repo", first ?? "");
        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId("reading-queue-drawer")).toHaveCount(0);
      });
    });
  }
}
