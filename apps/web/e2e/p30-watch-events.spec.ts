import { expect, test } from "@playwright/test";

test("multi-rule events stay grouped, keyboard operable, and individually readable", async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.getByTestId("open-signal-watchlist").click();
  const dialog = page.getByTestId("signal-watchlist-dialog");

  await dialog.getByRole("tab", { name: "守望規則" }).click();
  for (const name of ["P30 first matching rule", "P30 second matching rule"]) {
    await dialog.getByTestId("signal-watchlist-form-name").fill(name);
    await dialog.getByTestId("signal-watchlist-form-submit").click();
  }
  await dialog.getByRole("tab", { name: "警報動態" }).click();
  const groupToggle = dialog.getByTestId("signal-watchlist-group-toggle").first();

  await expect(groupToggle).toBeVisible();
  await expect(groupToggle).toContainText(/currently shown|目前顯示的|当前显示的/);
  await groupToggle.focus();
  await page.keyboard.press("Enter");
  await expect(groupToggle).toHaveAttribute("aria-expanded", "true");
  const group = groupToggle.locator("..");
  await expect(group.getByTestId("signal-watchlist-alert-watch").first()).toBeVisible();

  const markRead = group.getByTestId("signal-watchlist-acknowledge-one").first();
  await markRead.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByTestId("signal-watchlist-acknowledge-all")).toBeFocused();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("signal-watchlist-acknowledge-all-hint")).toContainText(/every priority filter|所有優先級|所有优先级/);
});
