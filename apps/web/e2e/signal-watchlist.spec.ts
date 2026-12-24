import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The signal watchlist on desktop and phone, in both themes, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

async function openWatchlist(page: Page, phone: boolean) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  if (phone) {
    await page.getByTestId("open-command-palette-mobile").click();
    await page.getByTestId("command-palette").getByRole("combobox").fill("訊號守望");
    await page.keyboard.press("Enter");
  } else {
    await page.getByTestId("open-signal-watchlist").click();
  }
  return page.getByTestId("signal-watchlist-dialog");
}

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(page: Page) {
  await settle(page);
  const overflow = await page.getByTestId("signal-watchlist-dialog").evaluate((box) => {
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
      const phone = width < 768;

      test("adds a rule, reads its alerts, opens a project", async ({ page }) => {
        const dialog = await openWatchlist(page, phone);
        await expect(dialog.getByRole("tab", { name: "警報動態" })).toBeVisible();
        await expectFits(page);

        await dialog.getByRole("tab", { name: "守望規則" }).click();
        await expect(dialog.getByTestId("signal-watchlist-watch")).toHaveCount(2);
        await dialog.getByLabel("規則名稱").fill("一條名字相當長的守望規則".repeat(4));
        await dialog.getByRole("button", { name: "新增規則" }).click();
        await expect(dialog.getByTestId("signal-watchlist-watch")).toHaveCount(3);
        await expectFits(page);

        await dialog.getByRole("tab", { name: "警報動態" }).click();
        const alerts = dialog.getByTestId("signal-watchlist-alert");
        await expect(alerts.first()).toBeVisible();
        await expectFits(page);
        await alerts.first().getByTestId("signal-watchlist-alert-repo").click();
        await expect(dialog).toBeHidden();
        await expect(page.getByRole("dialog")).toBeVisible();
      });

      test("stays quiet once everything is read, also after a reload", async ({ page }) => {
        const dialog = await openWatchlist(page, phone);
        await dialog.getByRole("tab", { name: "守望規則" }).click();
        await dialog.getByLabel("規則名稱").fill("全部");
        await dialog.getByRole("button", { name: "新增規則" }).click();
        await dialog.getByRole("tab", { name: "警報動態" }).click();
        await dialog.getByRole("button", { name: "全部標記已讀" }).click();
        await expect(dialog.getByTestId("signal-watchlist-empty")).toBeVisible();
        await expectFits(page);
        await page.reload();
        await expect(page.getByTestId("repo-row").first()).toBeVisible();
        if (!phone) await expect(page.getByTestId("open-signal-watchlist")).toHaveText("訊號守望");
      });
    });
  }
}
