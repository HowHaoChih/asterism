import { expect, test, type Page } from "@playwright/test";

const palette = (page: Page) => page.getByTestId("command-palette");
const rows = (page: Page) => page.locator("tr[data-login]");

async function openPalette(page: Page) {
  await page.keyboard.press("Control+k");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
}

async function choosePerson(page: Page, login: string) {
  await openPalette(page);
  const input = palette(page).getByRole("combobox");
  await input.fill(login);
  await palette(page).locator(`[data-key="person:${login}"]`).click();
}

async function selectSecondRow(page: Page) {
  await expect(rows(page).nth(1)).toBeVisible();
  const login = await rows(page).nth(1).getAttribute("data-login");
  if (!login) throw new Error("The second following row has no login");
  return login;
}

async function expectTargetFocused(page: Page, login: string) {
  await expect(page.locator(`tr[data-login="${login}"] a`)).toBeFocused();
  await expect(page.locator(`tr[data-login="${login}"]`)).toHaveAttribute("aria-current", "true");
}

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
});

test("targets a person from Library, supports keyboard navigation and repeated requests", async ({ page }) => {
  await page.getByTestId("nav-library").click();
  await page.getByTestId("nav-people").click();
  const login = await selectSecondRow(page);
  await page.getByTestId("nav-library").click();

  await choosePerson(page, login);
  await expectTargetFocused(page, login);

  const order = await rows(page).evaluateAll((elements) => elements.map((row) => row.getAttribute("data-login")));
  const index = order.indexOf(login);
  const next = order[(index + 1) % order.length]!;
  await page.keyboard.press("j");
  await expect(page.locator(`tr[data-login="${next}"]`)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("k");
  await expect(page.locator(`tr[data-login="${login}"]`)).toHaveAttribute("aria-current", "true");

  const popupPromise = page.waitForEvent("popup");
  await page.keyboard.press("o");
  const popup = await popupPromise;
  await expect.poll(() => popup.url()).toContain(`github.com/${login}`);
  await popup.close();

  await page.locator("tr[data-login] a").first().evaluate((el: HTMLElement) => el.focus());
  await choosePerson(page, login);
  await expectTargetFocused(page, login);

  const focusedLogin = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest("tr")?.dataset.login);
  await page.getByTestId("people-sort").focus();
  await page.getByTestId("people-sort").selectOption("signals");
  await expect(page.getByTestId("people-sort")).toBeFocused();
  await expect(page.locator(`tr[data-login="${focusedLogin}"]`)).toHaveCount(1);
});

test("targets a person from People taste and Escape cancels an unselected request", async ({ page }) => {
  await page.getByTestId("nav-people").click();
  const login = await selectSecondRow(page);
  await page.locator("#people-tab-taste").click();

  await choosePerson(page, login);
  await expectTargetFocused(page, login);

  await openPalette(page);
  await palette(page).getByRole("combobox").fill(login);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.locator(`tr[data-login="${login}"] a`)).toBeFocused();
});

test("announces when the requested person is removed before focus", async ({ page }) => {
  await page.getByTestId("nav-people").click();
  const login = await selectSecondRow(page);
  await openPalette(page);
  const input = palette(page).getByRole("combobox");
  await input.fill(login);
  await page.evaluate(() => {
    window.setTimeout = new Proxy(window.setTimeout, {
      apply(target, thisArg, args: [TimerHandler, number?, ...unknown[]]) {
        if (args[1] === 0) args[1] = 1000;
        return Reflect.apply(target, thisArg, args);
      },
    });
  });
  await palette(page).locator(`[data-key="person:${login}"]`).click();
  const row = page.locator(`tr[data-login="${login}"]`);
  await expect(row).toBeVisible();
  await row.locator(".rt-remove").click();
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId("people-keyboard-status")).toContainText(login);
});
