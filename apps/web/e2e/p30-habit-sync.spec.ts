import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * P30-06: weekly curation goals across two tabs, and the unsaved notice when the browser
 * refuses a write. Two pages share one browser context and therefore one localStorage.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const KEY = "asterism:curation-habit-goals";
const SCHEMA = "asterism.preferences.v1";

const TARGET = "curation-habit-studio-metric-newStars-target";

let pageErrors: string[] = [];

function track(page: Page): void {
  page.on("pageerror", (error) => pageErrors.push(String(error)));
}

test.beforeEach(async ({ context }) => {
  pageErrors = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const { hostname, pathname } = new URL(url);
    if (LOCAL_HOSTS.includes(hostname)) {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      if (!pathname.startsWith("/api/local/")) return route.continue();
    }
    return route.abort();
  });
});

test.afterEach(() => expect(pageErrors, "the pages must not throw").toEqual([]));

async function ready(page: Page): Promise<void> {
  track(page);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

async function openStudio(page: Page): Promise<Locator> {
  await page.keyboard.press("Control+k");
  const palette = page.getByTestId("command-palette");
  await palette.getByRole("combobox").fill("weekly goals");
  await page.keyboard.press("Enter");
  const studio = page.getByTestId("curation-habit-studio-modal");
  await expect(studio).toBeVisible();
  return studio;
}

async function openPack(page: Page): Promise<Locator> {
  await page.getByTestId("nav-settings").click();
  await expect(page.getByTestId("appearance-studio")).toBeVisible();
  await page.getByTestId("preferences-pack-open").click();
  const dialog = page.getByTestId("preferences-pack-modal");
  await expect(dialog).toBeVisible();
  return dialog;
}

const stored = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  }, KEY);

test("a studio open in one tab follows an import from another tab and edits do not overwrite it", async ({
  context,
  page,
}) => {
  await ready(page);
  const other = await context.newPage();
  await ready(other);

  const studio = await openStudio(page);
  await expect(studio.getByTestId(TARGET)).toHaveText("5");

  await openPack(other);
  await other.getByRole("tab").nth(1).click();
  await other.getByTestId("preferences-pack-text").fill(
    JSON.stringify({
      schema: SCHEMA,
      preferences: {
        "goals.newStars": 12,
        "goals.notesWritten": 8,
        "goals.queueReviews": 7,
      },
    }),
  );
  await other.getByTestId("preferences-pack-read").click();
  await other.getByTestId("preferences-pack-apply").click();
  await expect(other.getByTestId("preferences-pack-done")).toBeVisible();

  // The open studio picks up the import from the storage event.
  await expect(studio.getByTestId(TARGET)).toHaveText("12");
  await expect(
    studio.getByTestId("curation-habit-studio-metric-notesWritten-target"),
  ).toHaveText("8");
  await expect(
    studio.getByTestId("curation-habit-studio-metric-queueReviews-target"),
  ).toHaveText("7");

  // A change made afterwards merges onto the imported targets instead of replacing them.
  await studio.getByTestId("curation-habit-studio-metric-newStars-increase").click();
  await expect(studio.getByTestId(TARGET)).toHaveText("13");
  await expect
    .poll(() => stored(page))
    .toEqual({ version: 1, newStars: 13, notesWritten: 8, queueReviews: 7 });
  await expect.poll(() => stored(other)).toEqual({
    version: 1,
    newStars: 13,
    notesWritten: 8,
    queueReviews: 7,
  });
});

test("the Preferences Pack summary follows another tab's edit and keeps a pending import preview", async ({
  context,
  page,
}) => {
  await ready(page);
  const other = await context.newPage();
  await ready(other);

  await openPack(page);
  await expect(page.getByTestId("preferences-pack-json")).toContainText('"goals.newStars": 5');
  const studio = await openStudio(other);
  await studio.getByTestId("curation-habit-studio-metric-newStars-increase").click();
  await expect(page.getByTestId("preferences-pack-json")).toContainText('"goals.newStars": 6');

  // Start a pending import, then change goals in the other tab again.
  await page.getByRole("tab").nth(1).click();
  const pack = JSON.stringify({ schema: SCHEMA, preferences: { "goals.newStars": 12 } });
  await page.getByTestId("preferences-pack-text").fill(pack);
  await page.getByTestId("preferences-pack-read").click();
  await expect(page.getByTestId("preferences-pack-preview")).toBeVisible();
  await expect(page.getByTestId("preferences-pack-changed")).toContainText("12");

  await studio.getByTestId("curation-habit-studio-metric-newStars-increase").click();
  await expect(studio.getByTestId(TARGET)).toHaveText("7");

  await expect(page.getByTestId("preferences-pack-preview")).toBeVisible();
  const changed = page.getByTestId("preferences-pack-changed");
  await expect(changed).toContainText("7");
  await expect(changed).toContainText("12");
});

test("a refused save says the change is active for now, then retry persists it", async ({ page }) => {
  await ready(page);
  const studio = await openStudio(page);
  await expect(studio.getByTestId(TARGET)).toHaveText("5");

  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    const holder = window as unknown as { __restoreHabitSetItem?: () => void };
    holder.__restoreHabitSetItem = () => {
      Storage.prototype.setItem = original;
    };
    Storage.prototype.setItem = function setItem(name: string, value: string) {
      if (name === key) throw new DOMException("full", "QuotaExceededError");
      return original.call(this, name, value);
    };
  }, KEY);

  await studio.getByTestId("curation-habit-studio-metric-newStars-increase").click();
  // The change is shown at once even though the browser refused to keep it.
  await expect(studio.getByTestId(TARGET)).toHaveText("6");
  const warning = studio.getByTestId("curation-habit-studio-save-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("本次有效，尚未儲存");
  await expect(studio.getByTestId("curation-habit-studio-save-retry")).toHaveText("重試儲存");
  expect(await stored(page)).toBeNull();

  await page.evaluate(() => {
    (window as unknown as { __restoreHabitSetItem?: () => void }).__restoreHabitSetItem?.();
  });
  await studio.getByTestId("curation-habit-studio-save-retry").click();
  await expect(warning).toHaveCount(0);
  await expect(studio.getByTestId(TARGET)).toHaveText("6");
  await expect.poll(() => stored(page)).toEqual({
    version: 1,
    newStars: 6,
    notesWritten: 3,
    queueReviews: 2,
  });
});
