import { expect, test, type Page } from "@playwright/test";

/**
 * A note that is being written in the Library: "back" leaves the editor before the view, and the
 * text waits in memory until it is saved or cancelled. Offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const ROW = "li.library-row";

test.use({ actionTimeout: 10_000 });

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

const isPhone = (page: Page) => page.viewportSize()!.width < 768;

const goTo = (page: Page, view: string) =>
  page.getByTestId(isPhone(page) ? `nav-${view}-mobile` : `nav-${view}`).click();

async function openLibrary(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await goTo(page, "library");
  await expect(page.locator(ROW).first()).toBeVisible();
}

function noteOf(page: Page, repo: string) {
  const row = page.locator(`${ROW}[data-repo="${repo}"]`);
  return {
    row,
    menu: row.locator(".library-row-menu button").first(),
    saved: row.locator(".library-row-note"),
    field: row.getByPlaceholder("寫下備註"),
    tag: row.getByRole("textbox", { name: "新增標籤" }),
    save: row.getByRole("button", { name: "儲存筆記" }),
    cancel: row.getByRole("button", { name: "取消" }),
    async edit() {
      await row.hover();
      await row.locator(".library-row-menu button").first().click();
      const actions = isPhone(page) ? page.getByTestId("library-row-sheet") : row;
      await actions.getByRole("button", { name: /^(加筆記|編輯筆記)$/ }).last().click();
    },
  };
}

async function firstTwo(page: Page) {
  const names = await page
    .locator(ROW)
    .evaluateAll((rows) => rows.slice(0, 2).map((row) => (row as HTMLElement).dataset.repo!));
  return names.map((name) => noteOf(page, name));
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
]) {
  const phone = viewport.width < 768;
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: phone, isMobile: phone });

    test("back leaves the editor first, and the text waits for the next edit", async ({ page }) => {
      await openLibrary(page);
      const [a] = await firstTwo(page);
      await a.edit();
      await a.field.fill("Saved before");
      await a.save.click();
      await expect(a.saved).toHaveText("Saved before");

      await a.edit();
      await a.field.fill("Draft A");
      await a.tag.fill("half");
      await page.goBack();
      await expect(a.field).toHaveCount(0);
      await expect(a.menu).toBeFocused();
      await expect(a.saved).toHaveText("Saved before");

      await a.edit();
      await expect(a.field).toHaveValue("Draft A");
      await expect(a.tag).toHaveValue("half");
      await a.save.click();
      await expect(a.saved).toHaveText("Draft A");
      await a.edit();
      await expect(a.tag).toHaveValue("");
      await a.cancel.click();

      // Nothing is left in the way: the next "back" leaves the Library.
      await page.goBack();
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
    });

    test("drafts outlive a change of tabs, each for its own repository", async ({ page }) => {
      await openLibrary(page);
      const [a, b] = await firstTwo(page);
      await a.edit();
      await a.field.fill("Saved before");
      await a.save.click();
      await a.edit();
      await a.field.fill("Draft A");
      await b.edit();
      await expect(b.field).not.toHaveValue("Draft A");
      await b.field.fill("Draft B");

      // The tabs leave with both editors open.
      await goTo(page, "people");
      await expect(page.locator(ROW)).toHaveCount(0);
      await goTo(page, "library");
      await expect(a.saved).toHaveText("Saved before");
      await b.edit();
      await expect(b.field).toHaveValue("Draft B");
      await b.cancel.click();
      await expect(b.menu).toBeFocused();
      await b.edit();
      await expect(b.field).not.toHaveValue("Draft B");
      await b.cancel.click();
      await a.edit();
      await expect(a.field).toHaveValue("Draft A");
    });

    test("a note changed in the drawer meanwhile is asked about, not overwritten", async ({
      page,
    }) => {
      await openLibrary(page);
      const [a] = await firstTwo(page);
      const inDrawer = async (text: string) => {
        await a.row.locator(".library-row-name").click();
        const drawer = page.getByTestId("triage-drawer");
        await drawer.getByRole("textbox", { name: "筆記", exact: true }).fill(text);
        await page.goBack();
        await expect(drawer).toHaveCount(0);
      };
      await a.edit();
      await a.field.fill("First");
      await a.save.click();

      // Only the tags were changed here, so the note from the drawer stays.
      await a.edit();
      await a.tag.fill("extra ");
      await inDrawer("From the drawer");
      await expect(a.field).toHaveValue("From the drawer");
      await a.save.click();
      await expect(a.saved).toHaveText("From the drawer");
      // The row shows two tags; its tooltip has them all.
      await expect(a.row.locator('[title*="#extra"]')).toHaveCount(1);

      await a.edit();
      await a.field.fill("Mine");
      await inDrawer("Newer");
      const alert = a.row.getByRole("alert");
      await expect(alert).toHaveText(/已在別處修改.*Newer/);
      const mine = a.row.getByRole("button", { name: "保留我的" });
      await a.save.click();
      await expect(mine).toBeFocused();
      await expect(a.field).toHaveValue("Mine");
      if (phone) {
        for (const choice of [mine, a.row.getByRole("button", { name: "改用較新的" })]) {
          expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
      }
      expect(
        await page.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement;
          return scrollWidth - clientWidth;
        }),
      ).toBe(0);
      await a.row.screenshot({ path: test.info().outputPath("conflict.png") });
      await mine.press("Enter");
      await expect(a.field).toBeFocused();
      await expect(alert).toHaveCount(0);
      await a.save.click();
      await expect(a.saved).toHaveText("Mine");
    });
  });
}

test("resetting the data drops the drafts, and declining to reset does not", async ({ page }) => {
  await openLibrary(page);
  const [note] = await firstTwo(page);
  const askForReset = async () => {
    await goTo(page, "settings");
    await page.getByTestId("settings-nav-data").click();
    await page.getByRole("button", { name: "還原範例快照", exact: true }).click();
  };
  // Data of one's own makes the reset ask first.
  await note.edit();
  await note.field.fill("Saved before");
  await note.save.click();
  await note.edit();
  await note.field.fill("Unsaved");

  await askForReset();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await goTo(page, "library");
  await expect(note.saved).toHaveText("Saved before");
  await note.edit();
  await expect(note.field).toHaveValue("Unsaved");

  await askForReset();
  await page.getByRole("button", { name: "確認還原範例快照", exact: true }).click();
  await expect(page.getByText("已重置為內建範例體驗快照").first()).toBeVisible();
  await goTo(page, "library");
  await expect(note.row).toBeVisible();
  await note.edit();
  await expect(note.field).not.toHaveValue(/Unsaved|Saved before/);
});

test("importing a backup and undoing the import both drop the drafts", async ({ page }) => {
  await openLibrary(page);
  const [note] = await firstTwo(page);
  const draft = async () => {
    await note.edit();
    await expect(note.field).not.toHaveValue("Unsaved");
    await note.field.fill("Unsaved");
    await goTo(page, "settings");
    await page.getByTestId("settings-nav-data").click();
  };
  await draft();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "匯出本機備份" }).click();
  const backup = await (await download).path();
  await page.locator('input[type="file"]').first().setInputFiles(backup);
  const undo = page.getByRole("button", { name: "還原上一次匯入前的資料", exact: true });
  await expect(undo).toBeVisible();
  await goTo(page, "library");

  await draft();
  await undo.click();
  await page.getByRole("button", { name: "確認還原", exact: true }).click();
  await expect(undo).toHaveCount(0);
  await goTo(page, "library");
  await note.edit();
  await expect(note.field).not.toHaveValue("Unsaved");
});

test("an import that ends after the form was opened again closes the form", async ({ page }) => {
  await openLibrary(page);
  const [note] = await firstTwo(page);
  await goTo(page, "settings");
  await page.getByTestId("settings-nav-data").click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "匯出本機備份" }).click();
  const backup = await (await download).path();
  // The file takes as long to read as the test says.
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      await new Promise((resolve) => window.addEventListener("fixture-read", resolve, { once: true }));
      return read.call(this);
    };
  });
  await page.locator('input[type="file"]').first().setInputFiles(backup);
  await goTo(page, "library");
  await note.edit();
  await note.field.fill("Unsaved");
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-read")));
  await expect(note.field).toHaveCount(0);
  await expect(note.menu).toBeFocused();
  await note.edit();
  await expect(note.field).not.toHaveValue("Unsaved");
});
