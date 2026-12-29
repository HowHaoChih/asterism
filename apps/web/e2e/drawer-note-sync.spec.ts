import { expect, test, type Page } from "@playwright/test";
import { NativeGithub, SYNC_FILE, syncContent } from "./support/nativeGithub";
import { settle } from "./support/settle";

/**
 * Automatic Gist sync brings a newer note while the drawer is open, on a native shell with a fake
 * GitHub: what this device and the Gist hold afterwards, and how often it was uploaded.
 */
const GIST = "1".repeat(32);
const REPO = "acme/local";
const T1 = "2026-01-01T00:00:00.000Z";
/** Longer than an edit waits for its upload. */
const UPLOAD_WAIT = 10_000;
test.setTimeout(90_000);

const remoteContent = (note: string, decidedAt = T1) =>
  syncContent({ updatedAt: decidedAt, decisions: [{ repo: REPO, status: "keep", decidedAt, note, tags: ["cli"] }] });

let pageErrors: string[] = [];
test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
});
test.afterEach(() => expect(pageErrors).toEqual([]));

async function openLinked(page: Page): Promise<NativeGithub> {
  const github = new NativeGithub();
  github.accounts = { gho_reader: "reader" };
  github.gists = [{ id: GIST, owner: "reader", updatedAt: T1, content: remoteContent("Saved") }];
  await github.install(page, {
    token: "gho_reader",
    state: {
      demoSeed: false,
      config: {
        mode: "live", me: "reader", uiLanguage: "zh-TW", tastemakers: [], autoGistSync: true,
        gistSync: { gistId: GIST, ownerId: 1, writeVerified: true, lastDirection: "push", lastSyncedAt: T1 },
      },
      repos: {
        [REPO]: {
          fullName: REPO, description: "Synthetic", language: "Go", stars: 1, topics: [], createdAt: T1,
          pushedAt: T1, archived: false, htmlUrl: `https://github.com/${REPO}`,
        },
      },
      events: [],
      decisions: { [REPO]: { repo: REPO, decision: "keep", decidedAt: T1, note: "Saved", tags: ["cli"] } },
    },
  });
  await page.goto("/");
  await expect.poll(() => github.calls.length).toBeGreaterThan(0);
  await page.locator('[data-testid="nav-library"]:visible, [data-testid="nav-library-mobile"]:visible').first().click();
  await rowButton(page).click();
  await expect(note(page)).toHaveValue("Saved");
  return github;
}
const rowButton = (page: Page) => page.locator(`li[data-repo="${REPO}"] .library-row-name`);
const notes = (page: Page) => page.getByTestId("drawer-notes");
const note = (page: Page) => notes(page).locator("textarea");
const here = (page: Page) =>
  page.evaluate((repo) => {
    const file = JSON.parse(localStorage.getItem("test:native-state")!);
    return (file.state ?? file).decisions[repo].note;
  }, REPO);
const inGist = (github: NativeGithub) => JSON.parse(github.gists[0].content).decisions[0].note;
const patches = (github: NativeGithub) => github.calls.filter((call) => call.startsWith("PATCH ")).length;

/** Another device uploads, and this one checks as when its connection returns. */
async function syncFromElsewhere(page: Page, github: NativeGithub, text: string) {
  const updatedAt = new Date(Date.parse(github.gists[0].updatedAt) + 60_000).toISOString();
  github.gists[0] = { ...github.gists[0], updatedAt, content: remoteContent(text, updatedAt) };
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => here(page)).toBe(text);
}

test.describe("independent drafts on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Back keeps both drafts even when sync returns to the original note", async ({ page }) => {
    const github = await openLinked(page);
    const row = page.locator(`li.library-row[data-repo="${REPO}"]`);
    const menu = row.locator(".library-row-menu button").first();
    const libraryNote = row.getByPlaceholder("寫下備註");
    const editLibrary = async () => {
      await menu.tap();
      await page.getByTestId("library-row-sheet").getByRole("button", { name: "編輯筆記" }).tap();
    };
    const drawerBack = async () => {
      await page.goBack();
      await expect(notes(page)).toHaveCount(0);
      await expect(rowButton(page)).toBeFocused();
    };

    await drawerBack();
    await editLibrary();
    await libraryNote.fill("Library draft");
    await page.goBack();
    await expect(libraryNote).toHaveCount(0);
    await expect(menu).toBeFocused();

    await rowButton(page).tap();
    await note(page).fill("Mine");
    await syncFromElsewhere(page, github, "S1");
    await expect(notes(page).getByRole("alert")).toContainText("S1");
    await drawerBack();
    await rowButton(page).tap();
    await expect(note(page)).toHaveValue("Mine");
    await syncFromElsewhere(page, github, "Saved");
    await drawerBack();
    await rowButton(page).tap();
    await expect(note(page)).toHaveValue("Mine");
    await expect(notes(page).getByRole("alert")).toContainText("Saved");
    await notes(page).getByRole("button", { name: "改用較新的" }).tap();
    await expect(note(page)).toBeFocused();
    await expect(note(page)).toHaveValue("Saved");
    await drawerBack();
    await editLibrary();
    await expect(libraryNote).toHaveValue("Library draft");
    await page.waitForTimeout(UPLOAD_WAIT);
    expect({ here: await here(page), gist: inGist(github), patches: patches(github) })
      .toEqual({ here: "Saved", gist: "Saved", patches: 0 });
  });
});
async function closeDrawer(page: Page) {
  await page.keyboard.press("Escape");
  await expect(notes(page)).toHaveCount(0);
  await expect(rowButton(page)).toBeFocused();
}

test("closing the drawer without typing neither reverts the synced note nor uploads", async ({ page }) => {
  const github = await openLinked(page);
  await syncFromElsewhere(page, github, "Synced");
  await closeDrawer(page);
  await page.waitForTimeout(UPLOAD_WAIT);
  expect({ here: await here(page), gist: inGist(github), patches: patches(github) })
    .toEqual({ here: "Synced", gist: "Synced", patches: 0 });
});

test("leaving the untouched field saves nothing, and a new tag is uploaded with the synced note", async ({ page }) => {
  const github = await openLinked(page);
  await note(page).focus();
  await syncFromElsewhere(page, github, "Synced");
  await expect(note(page)).toHaveValue("Synced");
  await page.keyboard.press("Tab");
  const tag = notes(page).getByRole("textbox", { name: "新增標籤" });
  await tag.fill("new");
  await tag.press("Enter");
  await closeDrawer(page);
  await expect.poll(() => patches(github), { timeout: 20_000 }).toBe(1);
  const sent = JSON.parse(JSON.parse(github.uploads[0]).files[SYNC_FILE].content).decisions[0];
  expect([sent.note, sent.tags]).toEqual(["Synced", ["cli", "new"]]);
  expect(await here(page)).toBe("Synced");
});

for (const phone of [false, true]) {
  test.describe(phone ? "on a phone" : "on a desktop", () => {
    if (phone) test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });

    test("a note changed on both sides waits for a choice", async ({ page }, info) => {
      const github = await openLinked(page);
      await note(page).fill("Mine");
      await syncFromElsewhere(page, github, "Synced");
      const keep = notes(page).getByRole("button", { name: "保留我的" });
      const newer = notes(page).getByRole("button", { name: "改用較新的" });
      await expect(notes(page).getByRole("alert")).toContainText("Synced");
      await keep.scrollIntoViewIfNeeded();
      await settle(page);
      await page.screenshot({ path: info.outputPath("conflict.png") });
      const boxes = await Promise.all([keep, newer].map((button) => button.boundingBox()));
      const width = await page.evaluate(() => document.documentElement.clientWidth);
      for (const box of boxes) {
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        if (phone) expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      // Closing decides nothing: the synced note stays, the typed one waits.
      await closeDrawer(page);
      await page.waitForTimeout(UPLOAD_WAIT);
      expect({ here: await here(page), gist: inGist(github), patches: patches(github) })
        .toEqual({ here: "Synced", gist: "Synced", patches: 0 });

      await rowButton(page).click();
      await expect(note(page)).toHaveValue("Mine");
      if (phone) await keep.tap();
      else {
        await keep.focus();
        await page.keyboard.press("Enter");
      }
      await expect(note(page)).toBeFocused();
      await closeDrawer(page);
      await expect.poll(() => patches(github), { timeout: 20_000 }).toBe(1);
      expect([await here(page), inGist(github)]).toEqual(["Mine", "Mine"]);
    });
  });
}
