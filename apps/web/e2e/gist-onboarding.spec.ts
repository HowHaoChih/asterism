import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { NativeGithub, syncContent, type FakeGist } from "./support/nativeGithub";
import { settle } from "./support/settle";

/**
 * From signing in to the first sync, on a native shell with a fake GitHub: what the reader sees
 * for each answer, that nothing is written before a yes, and how each failure is recovered from.
 */

const ONE = "1".repeat(32);
const TWO = "2".repeat(32);
const CREATED = "c".repeat(32);
const T1 = "2026-01-01T00:00:00.000Z";
const gist = (id: string, over: Partial<FakeGist> = {}): FakeGist => ({
  id,
  owner: "reader",
  updatedAt: "2026-03-01T00:00:00Z",
  content: syncContent({
    decisions: [{ repo: "acme/remote", status: "keep", decidedAt: T1, note: `Note of ${id[0]}`, tags: [] }],
  }),
  ...over,
});
const stateWith = (gistSync?: object, login = "reader") => ({
  demoSeed: false,
  config: { mode: "live", me: login, uiLanguage: "zh-TW", tastemakers: [], ...(gistSync && { gistSync }) },
  repos: {},
  events: [],
  decisions: { "acme/local": { repo: "acme/local", decision: "keep", decidedAt: T1, note: "Local note", tags: [] } },
});

/** An unlinked quick upload whose first POST was limited or got no answer, as 0.3.0-beta.2 stored it. */
const queuedUpload = (login = "reader") => ({
  version: 2,
  ...stateWith(undefined, login),
  syncQueue: {
    items: [{
      id: "sq_mk2v8c1s_1_x7k2pd", kind: "push_gist", target: "global",
      enqueuedAt: "2026-03-01T00:00:00.000Z", attempts: 0, status: "pending",
    }],
    updatedAt: "2026-03-01T00:00:00.000Z",
  },
});

let pageErrors: string[] = [];
test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
});
test.afterEach(() => expect(pageErrors).toEqual([]));

const sync = (page: Page, name: string) => page.getByTestId(`gist-sync-${name}`);
const view = (page: Page, name: string) =>
  expect(sync(page, "state")).toHaveAttribute("data-view", name);

async function openSettings(
  page: Page,
  github: NativeGithub,
  seed: Parameters<NativeGithub["install"]>[1],
  section: "gist" | "github" = "gist",
) {
  await github.install(page, { state: stateWith(), ...seed });
  await page.goto("/");
  await page.locator('[data-testid="nav-settings"]:visible, [data-testid="nav-settings-mobile"]:visible').first().click();
  // On a phone each section of the settings is a page of its own.
  if (page.viewportSize()!.width < 768) await page.getByTestId(`settings-mobile-${section}`).click();
  await expect(page.getByTestId(section === "gist" ? "gist-studio" : "github-device-login")).toBeVisible();
}
async function openSync(page: Page) {
  await page.getByTestId("gist-studio-open").click();
  await expect(sync(page, "dialog")).toBeVisible();
}
const LINKED = { gistId: ONE, ownerId: 1, writeVerified: true, lastSyncedAt: T1, lastDirection: "push" };
/** GitHub gets the upload, but its answer is lost; `arrives` says whether the gist has changed. */
const loseUpload = (github: NativeGithub, arrives = true) => {
  github.refuse = ({ method, body }) => {
    if (method !== "PATCH") return null;
    if (arrives) github.gists[0].content = JSON.parse(body!).files["asterism-sync-v1.json"].content;
    return "offline";
  };
};
const uploadsOf = (github: NativeGithub) => github.calls.filter((call) => !call.startsWith("GET "));
/** The browser refuses to store these keys until the next reload, as with a full storage. */
const failStorage = (page: Page, ...keys: string[]) => page.evaluate((refused) => {
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (refused.includes(key)) throw new DOMException("full", "QuotaExceededError");
    setItem.call(this, key, value);
  };
  addEventListener("storage-works-again", () => { Storage.prototype.setItem = setItem; });
}, keys);
/** There is room again, without a reload. */
const healStorage = (page: Page) => page.evaluate(() => void dispatchEvent(new Event("storage-works-again")));
const failQueue = (page: Page) => failStorage(page, "asterism:reading-queue");
const DENSITY = "asterism:list-density";
const GOALS = "asterism:curation-habit-goals";
/** The two preferences as the browser has them stored. */
const storedPreferences = (page: Page) => page.evaluate(([density, goals]) => ({
  density: localStorage.getItem(density) ?? "comfortable",
  newStars: JSON.parse(localStorage.getItem(goals) ?? "{}").newStars ?? 5,
}), [DENSITY, GOALS]);
const storedQueue = (page: Page) => page.evaluate(() => localStorage.getItem("asterism:reading-queue") ?? "");
const withQueue = () => gist(ONE, {
  content: syncContent({
    decisions: [{ repo: "acme/remote", status: "keep", decidedAt: T1, note: "Remote note", tags: [] }],
    readingQueue: [{ repo: "acme/queued", status: "queued", goalNote: "Remote goal", addedAt: T1, updatedAt: T1 }],
  }),
});
const linkedId = (page: Page) => page.getByTestId("gist-studio-state");

function account(...gists: FakeGist[]): NativeGithub {
  const github = new NativeGithub();
  github.accounts = { gho_reader: "reader" };
  github.nextToken = "gho_reader";
  github.gists = gists;
  return github;
}

test("a same-name replacement cannot reuse a persisted Gist or preview it by ID", async ({ page }) => {
  const github = account(gist(ONE, { ownerId: 11 }));
  github.accountIds = { gho_reader: 11, gho_replacement: 22 };
  github.accounts.gho_replacement = "reader";
  const state = stateWith({ gistId: ONE, ownerId: 11, writeVerified: true });
  Object.assign(state.config, { autoGistSync: true });
  await openSettings(page, github, { state, token: "gho_replacement", locale: "en" });
  await expect(linkedId(page)).toHaveCount(0);
  expect(github.calls).toEqual([]);

  await openSync(page);
  await view(page, "none");
  await sync(page, "advanced").locator("summary").click();
  const reference = sync(page, "reference");
  await expect(reference).toHaveAccessibleName(/gist/i);
  await reference.fill(ONE);
  await reference.press("Enter");
  await expect(sync(page, "dialog")).toContainText("GitHub did not confirm this Gist");
  await expect(sync(page, "preview")).toHaveCount(0);
  await expect(sync(page, "dialog")).not.toContainText("Note of 1");
  expect(github.calls).toEqual(["GET /gists", `GET /gists/${ONE}`]);
  expect(github.uploads).toEqual([]);
});

/** One main action in reach, nothing cut off, and a full page on a phone. */
async function expectLayout(page: Page, where: string) {
  await settle(page);
  const report = await page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>('[data-testid="gist-sync-dialog"]')!;
    const box = dialog.getBoundingClientRect();
    const nodes = [...dialog.querySelectorAll<HTMLElement>("*:not(.sr-only):not(input)")];
    const visible = (el: HTMLElement) => el.checkVisibility() && el.getBoundingClientRect().width > 0;
    const main = [...dialog.querySelectorAll<HTMLElement>(".btn-primary")].filter(visible);
    return {
      page: document.documentElement.scrollWidth - innerWidth,
      box: [box.left, box.top, box.width, box.height].map(Math.round),
      cut: nodes
        .filter(visible)
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0)
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`),
      main: main.map((el) => {
        const { left, right, top, bottom, height } = el.getBoundingClientRect();
        return { inside: left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight, height };
      }),
      size: [innerWidth, innerHeight],
    };
  });
  expect(report.page, where).toBe(0);
  expect(report.cut, where).toEqual([]);
  expect(report.main, `${where}: one main action`).toHaveLength(1);
  expect(report.main[0].inside, where).toBe(true);
  if (report.size[0] < 640) {
    await expect(sync(page, "cancel").and(page.locator(":visible")), where).toHaveCount(0);
    expect(report.box, `${where}: full page`).toEqual([0, 0, ...report.size]);
    expect(report.main[0].height, where).toBeGreaterThanOrEqual(44);
  } else {
    expect(report.box[2], where).toBeLessThanOrEqual(640);
  }
}

const DEVICES = [
  { name: "390x844", viewport: { width: 390, height: 844 }, touch: true },
  { name: "412x915", viewport: { width: 412, height: 915 }, touch: true },
  { name: "1440", viewport: { width: 1440, height: 900 }, touch: false },
];
for (const device of DEVICES) {
  for (const theme of ["light", "dark"]) {
    test.describe(`${device.name} ${theme}`, () => {
      test.use({ viewport: device.viewport, hasTouch: device.touch, isMobile: device.touch });

      test("each state has one main action, fits, and recovers", async ({ page }, testInfo) => {
        const github = account();
        await openSettings(page, github, { token: "gho_reader", theme });
        const shot = async (name: string) => {
          await expectLayout(page, name);
          await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
        };
        github.refuse = () => "offline";
        await openSync(page);
        await view(page, "failed");
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await shot("offline");

        github.refuse = null;
        await sync(page, "retry").click();
        await view(page, "none");
        await expect(sync(page, "privacy")).toContainText("知道連結的人仍可讀取");
        await expect(sync(page, "reference")).toBeHidden();
        await shot("none");

        github.gists = [gist(ONE)];
        await sync(page, "create").click();
        await expect(sync(page, "appeared")).toBeVisible();
        await view(page, "one");
        await shot("one");
        await sync(page, "preview-gist").click();
        await expect(sync(page, "preview")).toBeVisible();
        await shot("preview");
        expect(github.uploads).toEqual([]);

        github.gists = [gist(ONE), gist(TWO, { updatedAt: "2026-04-01T00:00:00Z" })];
        await sync(page, "close").click();
        await openSync(page);
        await view(page, "many");
        await shot("many");
        await sync(page, "candidate").last().click();
        await sync(page, "preview-gist").click();
        await expect(sync(page, "preview")).toContainText(ONE);
        await sync(page, "confirm").click();
        await expect(sync(page, "done")).toBeVisible();
        await shot("done");
        await sync(page, "finish").click();
        await expect(linkedId(page)).toContainText(ONE);
        expect(github.gists[0].content).toContain("Local note");
        expect(github.gists[1].content).not.toContain("Local note");
        expect(github.calls).not.toContain("POST /gists");
        expect(github.unexpected.filter((call) => !call.startsWith("GET "))).toEqual([]);
      });
    });
  }
}

test.describe("a backup of a linked device", () => {
  test.setTimeout(90_000);
  for (const old of [true, false]) {
    test(old ? "with an old upload waits for a new review" : "without one keeps its automatic sync", async ({ page }) => {
      const github = account(gist(ONE));
      const link = { gistId: ONE, ownerId: 1, writeVerified: true, lastDirection: "push", lastSyncedAt: T1 };
      const state = stateWith(link);
      Object.assign(state.config, { autoGistSync: true });
      await openSettings(page, github, { token: "gho_reader", state });
      // Automatic sync is running before the import.
      await expect.poll(() => github.calls.length).toBeGreaterThan(0);
      const downloading = page.waitForEvent("download");
      await page.getByRole("button", { name: "匯出本機備份" }).click();
      const backup = JSON.parse(await readFile(await (await downloading).path(), "utf8"));
      expect(backup.config).toMatchObject({ autoGistSync: true, gistSync: { gistId: ONE, writeVerified: true } });
      backup.decisions["acme/local"].note = "Imported note";
      if (old) backup.syncQueue = queuedUpload().syncQueue;
      const importing = async () => {
        await page.locator('#settings-data-backup input[type="file"]').setInputFiles({
          name: "asterism-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup, null, 2)),
        });
        await expect(page.locator(".toast-pill")).toContainText("匯入");
      };
      github.calls = [];
      await importing();
      if (!old) {
        await expect.poll(() => github.calls.includes(`PATCH /gists/${ONE}`), { timeout: 20_000 }).toBe(true);
        return;
      }
      // Longer than an edit waits for its upload.
      await page.waitForTimeout(10_000);
      expect(github.calls).toEqual([]);
      await page.reload();
      await page.getByTestId("nav-settings").click();
      await expect(linkedId(page)).toBeVisible();
      await page.waitForTimeout(3_000);
      expect(github.calls).toEqual([]);
      await openSync(page);
      await expect(sync(page, "preview")).toBeVisible();
      expect(github.calls.filter((call) => !call.startsWith("GET "))).toEqual([]);
      await sync(page, "confirm").click();
      await expect(sync(page, "done")).toBeVisible();
      expect(github.calls.filter((call) => !call.startsWith("GET "))).toEqual([`PATCH /gists/${ONE}`]);
      expect(github.uploads.at(-1)).toContain("Imported note");
    });
  }
});

test.describe("a backup from when automatic sync was allowed", () => {
  test.setTimeout(90_000);
  for (const change of ["automatic sync was turned off", "another account signed in", "GitHub refused the sign-in"]) {
    test(`sends nothing after ${change}`, async ({ page }) => {
      const github = account(gist(ONE));
      github.accounts.gho_other = "other";
      const state = stateWith({ gistId: ONE, ownerId: 1, writeVerified: true, lastDirection: "push", lastSyncedAt: T1 });
      Object.assign(state.config, { autoGistSync: true });
      await openSettings(page, github, { token: "gho_reader", state });
      await expect.poll(() => github.calls.length).toBeGreaterThan(0);
      const downloading = page.waitForEvent("download");
      await page.getByRole("button", { name: "匯出本機備份" }).click();
      const backup = await readFile(await (await downloading).path());
      expect(JSON.parse(backup.toString("utf8")).config).toMatchObject({ autoGistSync: true });

      const auto = page.getByTestId("gist-auto-sync-switch");
      if (change === "automatic sync was turned off") {
        await auto.click();
      } else if (change === "another account signed in") {
        github.nextToken = "gho_other";
        const card = page.getByTestId("github-device-login");
        await card.getByRole("button", { name: "登出" }).click();
        await card.getByRole("button", { name: "使用 GitHub 登入" }).click();
        await expect(card.getByRole("button", { name: "登出" })).toBeVisible();
      } else {
        github.refuse = () => ({ status: 401, headers: {}, text: "{}" });
        await openSync(page);
        await view(page, "failed");
        await sync(page, "close").click();
        github.refuse = null;
      }
      await page.waitForTimeout(1_000);
      github.calls = [];
      const uploads = github.uploads.length;
      await page.locator('#settings-data-backup input[type="file"]').setInputFiles({
        name: "asterism-backup.json", mimeType: "application/json", buffer: backup,
      });
      await expect(page.locator(".toast-pill")).toContainText("匯入");
      await page.waitForTimeout(10_000);
      expect(github.calls).toEqual([]);
      if (change === "another account signed in") await expect(linkedId(page)).toHaveCount(0);
      else await expect(linkedId(page)).toContainText(ONE);
      await page.reload();
      await page.getByTestId("nav-settings").click();
      if (change === "another account signed in") await expect(linkedId(page)).toHaveCount(0);
      else await expect(linkedId(page)).toContainText(ONE);
      await page.waitForTimeout(3_000);
      expect([github.calls, github.uploads.length]).toEqual([[], uploads]);
      if (await auto.count()) await expect(auto).not.toBeChecked();
    });
  }
});

test.describe("undoing an import", () => {
  test.setTimeout(90_000);
  for (const change of ["nothing else changed", "another account signed in", "the account signed out", "GitHub refused the sign-in"]) {
    test(`after ${change}`, async ({ page }) => {
      const github = account(gist(ONE));
      github.accounts.gho_other = "other";
      const state = stateWith({ gistId: ONE, ownerId: 1, writeVerified: true, lastDirection: "push", lastSyncedAt: T1 });
      Object.assign(state.config, { autoGistSync: true });
      await openSettings(page, github, { token: "gho_reader", state });
      await expect.poll(() => github.calls.length).toBeGreaterThan(0);
      await page.locator('#settings-data-backup input[type="file"]').setInputFiles({
        name: "asterism-backup.json", mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({ version: 2, ...stateWith(), decisions: {} })),
      });
      const restore = page.getByRole("button", { name: "還原上一次匯入前的資料" });
      await expect(restore).toBeVisible();

      const card = page.getByTestId("github-device-login");
      if (change === "another account signed in") {
        github.nextToken = "gho_other";
        await card.getByRole("button", { name: "登出" }).click();
        await card.getByRole("button", { name: "使用 GitHub 登入" }).click();
        await expect(card.getByRole("button", { name: "登出" })).toBeVisible();
      } else if (change === "the account signed out") {
        await card.getByRole("button", { name: "登出" }).click();
        await expect(card.getByRole("button", { name: "登出" })).toHaveCount(0);
      } else if (change === "GitHub refused the sign-in") {
        github.refuse = () => ({ status: 401, headers: {}, text: "{}" });
        await openSync(page);
        await view(page, "failed");
        await sync(page, "close").click();
        github.refuse = null;
      }
      await page.waitForTimeout(1_000);
      github.calls = [];
      const uploads = github.uploads.length;
      await restore.click();
      await page.getByRole("button", { name: "確認還原" }).click();
      await expect(restore).toHaveCount(0);

      if (change === "nothing else changed") {
        // Automatic sync goes on by itself.
        await expect.poll(() => github.calls.length, { timeout: 20_000 }).toBeGreaterThan(0);
        await expect(linkedId(page)).toContainText(ONE);
        return;
      }
      await page.waitForTimeout(10_000);
      expect(github.calls).toEqual([]);
      await page.reload();
      await page.getByTestId("nav-settings").click();
      await expect(page.getByTestId("gist-studio")).toBeVisible();
      await page.waitForTimeout(3_000);
      expect([github.calls, github.uploads.length]).toEqual([[], uploads]);
      await expect(restore).toHaveCount(0);
      if (change === "GitHub refused the sign-in") await expect(linkedId(page)).toContainText(ONE);
      else await expect(linkedId(page)).toHaveCount(0);
      const kept = await page.evaluate(() => localStorage.getItem("asterism_v2_state_fallback"));
      if (kept) expect(kept).not.toContain("gho_");
      await page.getByTestId("nav-library").click();
      await expect(page.getByText("acme/local").first()).toBeVisible();
    });
  }
});

test("a search overtaken by import and undo requires a fresh search", async ({ page }) => {
  const github = account(gist(ONE));
  await openSettings(page, github, {}, "github");
  let release = () => {};
  github.gate = new Promise((resolve) => (release = resolve));
  const card = page.getByTestId("github-device-login");
  await card.getByRole("button", { name: "使用 GitHub 登入" }).click();
  await expect.poll(() => github.calls).toEqual(["GET /gists"]);
  const next = page.getByTestId("gist-next-step");
  await next.evaluate((node) => node.setAttribute("data-same-mount", ""));

  await page.locator('#settings-data-backup input[type="file"]').setInputFiles({
    name: "asterism-backup.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 2, ...stateWith({ gistId: TWO, writeVerified: true }) })),
  });
  await expect(linkedId(page)).toHaveCount(0);
  github.gate = null;
  await page.getByRole("button", { name: "還原上一次匯入前的資料" }).click();
  await page.getByRole("button", { name: "確認還原" }).click();
  await expect(linkedId(page)).toHaveCount(0);
  release();
  await expect(next).toContainText("結果已捨棄");
  expect(github.calls).toEqual(["GET /gists"]);
  await page.getByTestId("gist-next-step-action").click();
  await expect(next).toContainText("找到你的同步 Gist");
  await expect(next).toHaveAttribute("data-same-mount", "");
  expect(github.calls).toEqual(["GET /gists", "GET /gists"]);

  await page.getByTestId("gist-next-step-action").click();
  await expect(sync(page, "preview")).toContainText(ONE);
  expect(github.calls.filter((call) => !call.startsWith("GET "))).toEqual([]);
  expect(github.uploads).toEqual([]);
  await sync(page, "confirm").click();
  await expect(sync(page, "done")).toBeVisible();
  expect(github.calls.filter((call) => !call.startsWith("GET "))).toEqual([`PATCH /gists/${ONE}`]);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("signs in, previews the only gist and merges after a yes", async ({ page }) => {
    const github = account(
      gist("a".repeat(32), { isPublic: true }),
      gist("b".repeat(32), { sync: false }),
      gist(ONE),
    );
    await openSettings(page, github, {});
    await openSync(page);
    await view(page, "signIn");
    await expectLayout(page, "sign in");
    await expect(sync(page, "dialog")).not.toContainText("Token");
    expect(github.calls).toEqual([]);
    await sync(page, "open-github").click();
    await expect(sync(page, "dialog")).toHaveCount(0);
    await expect(page.getByTestId("github-device-code")).toBeInViewport();

    // The dialog comes back by itself once GitHub has said yes.
    await view(page, "one");
    await expect(sync(page, "candidate")).toContainText(ONE);
    await expect(linkedId(page)).toHaveCount(0);
    await sync(page, "preview-gist").click();
    await expect(sync(page, "preview")).toBeVisible();
    await expect(linkedId(page)).toHaveCount(0);
    expect(github.uploads).toEqual([]);
    await sync(page, "confirm").click();
    await expect(sync(page, "done")).toBeVisible();
    expect(github.gists[2].content).toContain("Local note");
    expect(github.gists[2].content).toContain("Note of 1");
    expect(github.uploads.join()).not.toContain("gho_reader");
  });

  test("leads from the sign-in card to the preview", async ({ page }) => {
    const github = account(gist(ONE));
    await openSettings(page, github, {}, "github");
    await page.getByTestId("github-device-login").getByRole("button", { name: "使用 GitHub 登入" }).click();
    const next = page.getByTestId("gist-next-step");
    await expect(next).toContainText("找到你的同步 Gist");
    await expect(linkedId(page)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await page.getByTestId("gist-next-step-action").click();
    await expect(sync(page, "preview")).toBeVisible();
    expect(github.calls.every((call) => call.startsWith("GET "))).toBe(true);
  });

  test("an expired sign-in is renewed and the sync goes on", async ({ page }) => {
    const github = account(gist(ONE));
    await openSettings(page, github, {
      token: "gho_expired",
      state: stateWith({ gistId: ONE, ownerId: 1, lastSyncedAt: T1, lastDirection: "push" }),
    });
    await openSync(page);
    await view(page, "failed");
    await expect(sync(page, "state")).toContainText("GitHub 登入已失效（401）");
    await expect(sync(page, "dialog")).not.toContainText("Token");
    await expect(sync(page, "create")).toHaveCount(0);
    await expectLayout(page, "expired");
    await sync(page, "fix-token").click();
    await view(page, "one");
    await sync(page, "preview-gist").click();
    await expect(sync(page, "preview")).toBeVisible();
    await expect(sync(page, "confirm")).toBeEnabled();
    expect(github.uploads).toEqual([]);
  });

  test("renewing the sign-in opens the GitHub page, and one step back leads to the sync", async ({ page }) => {
    const github = account(gist(ONE), gist(TWO));
    await openSettings(page, github, { token: "gho_expired" });
    await openSync(page);
    await view(page, "failed");
    await expect(sync(page, "candidate")).toHaveCount(0);
    github.codePending = true;
    await sync(page, "fix-token").tap();
    const anchor = page.locator("#settings-section-github");
    const opener = page.getByTestId("gist-studio-open");
    await expect(page.getByTestId("github-device-code")).toBeInViewport();
    await expect(anchor).toBeFocused();
    await expect(opener).toBeHidden();
    await page.goBack();
    await expect(opener).toBeFocused();
    await expect(opener).toBeInViewport();
    await expect(page.getByTestId("settings-mobile-back")).toBeVisible();

    // The sign-in goes on meanwhile, and its answer brings the sync back.
    github.codePending = false;
    await view(page, "many");
    const candidates = sync(page, "candidate");
    for (const row of await candidates.all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // The whole row is the target, not only its small radio button.
    const box = (await candidates.last().boundingBox())!;
    await candidates.last().tap({ position: { x: box.width - 6, y: box.height - 6 } });
    await expect(candidates.last().getByRole("radio")).toBeChecked();
    await sync(page, "preview-gist").tap();
    await expect(sync(page, "preview")).toBeVisible();
    await expect(sync(page, "confirm")).toBeEnabled();
    expect(github.uploads).toEqual([]);
    expect(github.calls.filter((call) => !call.startsWith("GET "))).toEqual([]);
    await expect(linkedId(page)).toHaveCount(0);
    await sync(page, "close").tap();
    await expect(opener).toBeFocused();
  });

  test("the GitHub page has one live message, and gives the focus back after the sync", async ({ page }) => {
    const github = account(gist(ONE));
    await openSettings(page, github, { token: "gho_expired" });
    await openSync(page);
    await view(page, "failed");
    github.codePending = true;
    // Every set of messages the card shows from here on.
    await page.evaluate(() => {
      const card = document.querySelector('[data-testid="github-device-login"]')!;
      const seen: string[][] = [];
      Object.assign(window, { liveMessages: seen });
      new MutationObserver(() => {
        seen.push([...card.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].map((el) => el.textContent ?? ""));
      }).observe(card, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await sync(page, "fix-token").tap();
    await expect(page.getByTestId("github-device-code")).toBeInViewport();
    github.codePending = false;
    await view(page, "one");
    const seen = await page.evaluate(() => Reflect.get(window, "liveMessages") as string[][]);
    expect(seen.flat()).toContain("正在連線至 GitHub…");
    expect(seen.filter((messages) => messages.length > 1)).toEqual([]);
    await sync(page, "close").tap();
    await expect(page.locator("#settings-section-github")).toBeFocused();
    await page.getByTestId("settings-mobile-back").tap();
    await expect(page.getByTestId("gist-studio-open")).toBeFocused();
    expect(github.uploads).toEqual([]);
  });

  test("the code is on screen when the sync came back over the first settings page", async ({ page }) => {
    const github = account(gist(ONE));
    await openSettings(page, github, { token: "gho_expired" });
    await openSync(page);
    github.codePending = true;
    await sync(page, "fix-token").tap();
    await expect(page.getByTestId("github-device-code")).toBeInViewport();
    await page.getByTestId("settings-mobile-back").tap();
    await page.getByTestId("settings-mobile-back").tap();
    await expect(page.getByTestId("settings-mobile-root")).toBeVisible();
    // GitHub hands out a sign-in that is refused right away.
    github.nextToken = "gho_revoked";
    github.refuse = () => ({ status: 401, headers: {}, text: "{}" });
    github.accounts.gho_revoked = "reader";
    github.codePending = false;
    await view(page, "failed");
    github.codePending = true;
    await sync(page, "fix-token").tap();
    await expect(page.getByTestId("github-device-code")).toBeInViewport();
    await expect(page.locator("#settings-section-github")).toBeFocused();
    expect(new URL(page.url()).hash).toBe("");
    await page.getByTestId("settings-mobile-back").tap();
    await expect(page.getByTestId("settings-mobile-root")).toBeVisible();
  });

  test("missing permission and a rate limit lead to different ways out", async ({ page }) => {
    const github = account(gist(ONE));
    const refuse = (headers: Record<string, string>) => () => ({ status: 403, headers, text: "{}" });
    github.refuse = refuse({ "x-ratelimit-remaining": "0" });
    await openSettings(page, github, { token: "gho_reader" });
    await openSync(page);
    await view(page, "failed");
    await expect(sync(page, "state")).toContainText("請求上限");
    await expect(sync(page, "fix-token")).toHaveCount(0);
    github.refuse = refuse({});
    await sync(page, "retry").click();
    await expect(sync(page, "state")).toContainText("沒有 Gist 權限（403）");
    await expect(sync(page, "retry")).toHaveCount(0);
    github.refuse = null;
    await sync(page, "fix-token").click();
    await view(page, "one");
  });

  test("a merge says what is known after a refused upload", async ({ page }) => {
    const github = account(gist(ONE));
    github.accounts = { ghp_reader: "reader" };
    await openSettings(page, github, { token: "ghp_reader", state: stateWith(LINKED) });
    await openSync(page);
    await expect(sync(page, "preview")).toBeVisible();
    github.refuse = ({ method }) => (method === "PATCH" ? { status: 403, headers: {}, text: "{}" } : null);
    await sync(page, "confirm").click();
    await view(page, "failed");
    const problem = sync(page, "local");
    await expect(problem).toContainText("合併結果已存在這台裝置");
    await expect(problem).not.toContainText(/沒有上傳或變更|只差上傳|可能已經更新/);
    await expect(problem).toContainText("重新比對");
    await expectLayout(page, "refused upload");
    expect(github.gists[0].content).not.toContain("Local note");
    github.refuse = null;
    await sync(page, "compare-again").click();
    await expect(problem).toHaveCount(0);
    await expect(sync(page, "identical")).toHaveCount(0);
  });

  test("a lost answer does not lead to a second gist", async ({ page }) => {
    const github = account();
    await openSettings(page, github, { token: "gho_reader" });
    await openSync(page);
    await view(page, "none");
    github.loseCreateAnswer = true;
    // The account does not list the new gist yet.
    const list = github.gists;
    await sync(page, "create").click();
    await view(page, "unsure");
    await expectLayout(page, "lost answer");
    github.gists = [];
    await sync(page, "close").click();
    await openSync(page);
    await expect(sync(page, "unsure")).toContainText("可能會有兩份");
    await expect(sync(page, "create")).toHaveCount(0);
    await expectLayout(page, "still nothing");
    github.gists = list;
    await sync(page, "retry").click();
    await view(page, "one");
    await expect(sync(page, "candidate")).toContainText(CREATED);
    expect(github.calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
    expect(JSON.parse(github.uploads[0]).public).toBe(false);
  });

  const writes = (github: NativeGithub) => github.calls.filter((call) => !call.startsWith("GET "));
  const attempts = (page: Page) => page.evaluate(() => Object.fromEntries(
    Object.entries({ ...localStorage }).filter(([key]) => key.startsWith("asterism:gist-create-pending"))
      .map(([key, value]) => [key.split(":")[2] ?? "", String(value).split(":")[0]]),
  ));
  const reopen = async (page: Page) => {
    await page.reload();
    await page.getByTestId("nav-settings-mobile").tap();
    await page.getByTestId("settings-mobile-gist").tap();
    await openSync(page);
  };

  test("after a reload the same account can create again, once, after a search and a yes", async ({ page }) => {
    const github = account();
    await openSettings(page, github, { token: "gho_reader" });
    await openSync(page);
    await view(page, "none");
    github.loseCreateAnswer = true;
    await sync(page, "create").tap();
    await view(page, "unsure");
    github.gists = [];
    github.loseCreateAnswer = false;
    github.refuse = () => "offline";
    await reopen(page);
    await view(page, "failed");
    await expect(sync(page, "create")).toHaveCount(0);
    github.refuse = null;
    await sync(page, "retry").tap();
    await expect(sync(page, "unsure")).toContainText("可能會有兩份");
    await expect(sync(page, "create")).toHaveCount(0);
    await expectLayout(page, "after a reload");
    expect(writes(github)).toEqual(["POST /gists"]);
    await sync(page, "create-anyway").tap();
    await sync(page, "create").dblclick();
    await expect(sync(page, "done")).toBeVisible();
    expect(writes(github)).toEqual(["POST /gists", "POST /gists"]);
    expect(await attempts(page)).toEqual({});
  });

  test("a reload during the creation leads to the gist it made", async ({ page }) => {
    const github = account();
    await openSettings(page, github, { token: "gho_reader" });
    await openSync(page);
    await view(page, "none");
    github.loseCreateAnswer = true;
    // GitHub gets the request, and the page is gone before the answer.
    const handle = github.handle.bind(github);
    github.handle = async (request) => {
      const response = await handle(request);
      if (request.method === "POST" && request.url.endsWith("/gists")) await new Promise(() => {});
      return response;
    };
    await sync(page, "create").tap();
    await expect.poll(() => writes(github)).toEqual(["POST /gists"]);
    github.handle = handle;
    const created = github.gists;
    github.gists = [];
    await reopen(page);
    await view(page, "unsure");
    await expect(sync(page, "state")).toContainText("一分鐘");
    await expect(sync(page, "create")).toHaveCount(0);
    github.gists = created;
    await sync(page, "retry").tap();
    await view(page, "one");
    await expect(sync(page, "candidate")).toContainText(CREATED);
    await sync(page, "preview-gist").tap();
    await expect(sync(page, "preview")).toBeVisible();
    await expect(linkedId(page)).toHaveCount(0);
    expect(writes(github)).toEqual(["POST /gists"]);
  });

  test("two accounts each keep and settle their own unclear creation", async ({ page }) => {
    const github = account();
    github.accounts = { gho_reader: "reader", gho_other: "other" };
    const switchTo = async (token: string) => {
      await page.evaluate((next) => sessionStorage.setItem("test:github-token", next), token);
      await reopen(page);
    };
    await openSettings(page, github, { token: "gho_reader" });
    await openSync(page);
    await view(page, "none");
    github.loseCreateAnswer = true;
    await sync(page, "create").tap();
    await view(page, "unsure");
    github.gists = [];

    // The second account is offered a creation of its own, and learns nothing about the first.
    await switchTo("gho_other");
    await view(page, "none");
    await expect(sync(page, "unsure")).toHaveCount(0);
    await expect(sync(page, "dialog")).not.toContainText(/reader|c{32}/);
    await expectLayout(page, "second account");
    expect(writes(github)).toHaveLength(1);
    await sync(page, "create").tap();
    await view(page, "unsure");
    expect(writes(github)).toHaveLength(2);
    expect(await attempts(page)).toEqual({ 1: "unknown", 2: "unknown" });
    github.gists = [];
    github.loseCreateAnswer = false;

    // Back to the first one: it needs its own search and its own yes.
    await switchTo("gho_reader");
    await expect(sync(page, "unsure")).toBeVisible();
    await expect(sync(page, "create")).toHaveCount(0);
    await sync(page, "create-anyway").tap();
    await sync(page, "create").dblclick();
    await expect(sync(page, "done")).toBeVisible();
    expect(writes(github)).toHaveLength(3);
    expect(await attempts(page)).toEqual({ 2: "unknown" });
    expect(github.gists.map(({ owner }) => owner)).toEqual(["reader"]);
  });

  test("an upload left by the beta is recovered once per account, each after its own search and yes", async ({ page }) => {
    const github = account();
    await openSettings(page, github, { token: "gho_reader", state: queuedUpload() });
    expect(github.calls).toEqual([]);
    expect(await attempts(page)).toEqual({ "": "legacy" });
    await openSync(page);
    await expect(sync(page, "unsure")).toContainText("不知道當時用的是哪個帳號");
    await expect(sync(page, "content")).toBeVisible();
    await expect(sync(page, "create")).toHaveCount(0);
    await expectLayout(page, "old upload");
    await sync(page, "create-anyway").tap();
    await expect(sync(page, "create")).toBeEnabled();

    // The yes does not outlive the page.
    await reopen(page);
    await expect(sync(page, "create-anyway")).not.toBeChecked();
    await expect(sync(page, "create")).toHaveCount(0);
    expect(writes(github)).toEqual([]);

    // A gist that shows up in the check right before the creation is compared instead.
    await sync(page, "create-anyway").tap();
    github.gists = [gist(ONE)];
    await sync(page, "create").tap();
    await view(page, "one");
    expect(writes(github)).toEqual([]);
    github.gists = [];
    await sync(page, "close").tap();
    await openSync(page);
    await sync(page, "create-anyway").tap();
    await sync(page, "create").dblclick();
    await expect(sync(page, "done")).toBeVisible();
    expect(writes(github)).toEqual(["POST /gists"]);
    // The local note of now, and the record is kept for the other accounts.
    expect(github.uploads[0]).toContain("Local note");
    expect(await attempts(page)).toEqual({ "": "legacy" });
  });

  test("nothing is sent for a sign-in GitHub names no account for", async ({ page }) => {
    const github = account();
    await openSettings(page, github, { token: "gho_reader" });
    await openSync(page);
    await view(page, "none");
    for (const status of [403, 404, 200]) {
      github.refuseAccount = () => ({ status, headers: {}, text: '{"login":"reader"}' });
      const before = [...github.calls];
      await sync(page, "create").tap();
      await view(page, "failed");
      await expect(sync(page, "create")).toHaveCount(0);
      expect(github.calls).toEqual(before);
      await expectLayout(page, `unnamed ${status}`);
      await sync(page, "close").tap();
      github.refuseAccount = null;
      await openSync(page);
      await view(page, "none");
    }
    expect(writes(github)).toEqual([]);
    expect(await attempts(page)).toEqual({});
  });

  test("a classic token without the gist scope is not an empty account", async ({ page }) => {
    const github = account();
    github.accounts = { ghp_classic: "reader" };
    github.refuse = () => ({ status: 200, headers: { "x-oauth-scopes": "repo" }, text: "[]" });
    await openSettings(page, github, { token: "ghp_classic" });
    await openSync(page);
    await view(page, "failed");
    await expect(sync(page, "state")).toContainText("gist scope");
    await expect(sync(page, "create")).toHaveCount(0);
    await expectLayout(page, "missing scope");
    await sync(page, "fix-token").tap();
    await expect(page.locator("#settings-section-github")).toBeFocused();
    expect(writes(github)).toEqual([]);
  });

  test("creates again only after a complete empty search and another yes", async ({ page }) => {
    const github = account();
    await openSettings(page, github, { token: "gho_reader" });
    await openSync(page);
    github.loseCreateAnswer = true;
    await sync(page, "create").tap();
    await view(page, "unsure");
    github.gists = [];
    github.loseCreateAnswer = false;
    const posts = () => github.calls.filter((call) => call === "POST /gists").length;
    github.refuse = () => "offline";
    await sync(page, "retry").tap();
    await view(page, "failed");
    await expect(sync(page, "create")).toHaveCount(0);
    github.refuse = null;
    await sync(page, "retry").tap();
    await expect(sync(page, "unsure")).toBeVisible();
    await expect(sync(page, "create")).toHaveCount(0);
    expect(posts()).toBe(1);
    await sync(page, "create-anyway").tap();
    expect(posts()).toBe(1);
    await sync(page, "create").tap();
    await expect(sync(page, "done")).toBeVisible();
    expect(posts()).toBe(2);
  });

  test("finds a gist on the second page, and a failed second page is no answer", async ({ page }) => {
    const others = Array.from({ length: 100 }, (_, i) => gist(String(i).padStart(32, "0"), { sync: false }));
    const github = account(...others, gist(ONE));
    let calls = 0;
    github.refuse = ({ url }) => (url.includes("page=2") && (calls += 1) === 1 ? "offline" : null);
    await openSettings(page, github, { token: "gho_reader" });
    await openSync(page);
    await view(page, "failed");
    await expect(sync(page, "create")).toHaveCount(0);
    await sync(page, "retry").tap();
    await view(page, "one");
    await expect(sync(page, "candidate")).toContainText(ONE);
    expect(github.pages).toEqual([1, 1, 2]);
    expect(github.calls).toHaveLength(4);
    expect(github.uploads).toEqual([]);
  });

  test("another account neither reads nor writes the gist of the first", async ({ page }) => {
    const github = account(gist(ONE), gist(TWO, { owner: "other" }));
    github.accounts.gho_other = "other";
    await openSettings(page, github, {
      token: "gho_other",
      state: stateWith({ gistId: ONE, ownerId: 1, writeVerified: false }, "other"),
    });
    await openSync(page);
    await view(page, "one");
    await expectLayout(page, "replacement account");
    expect(github.calls).toEqual(["GET /gists"]);
    await expect(sync(page, "candidate")).toContainText(TWO);
    await sync(page, "preview-gist").click();
    await sync(page, "confirm").click();
    await expect(sync(page, "done")).toBeVisible();
    expect(github.calls.filter((call) => call.includes(ONE))).toEqual([]);
    expect(github.gists[0].content).not.toContain("Local note");
  });

  test("an answer for the first account is dropped after signing in as another", async ({ page }) => {
    const github = account(gist(ONE), gist(TWO, { owner: "other" }));
    github.accounts.gho_other = "other";
    await openSettings(page, github, {}, "github");
    let release = () => {};
    github.gate = new Promise((resolve) => (release = resolve));
    const login = page.getByTestId("github-device-login");
    await login.getByRole("button", { name: "使用 GitHub 登入" }).click();
    await expect.poll(() => github.calls.length).toBe(1);
    await login.getByRole("button", { name: "登出", exact: true }).click();
    github.nextToken = "gho_other";
    github.gate = null;
    await login.getByRole("button", { name: "使用 GitHub 登入" }).click();
    await expect.poll(() => github.calls.length).toBe(2);
    release();
    await page.getByTestId("gist-next-step-action").click();
    await expect(sync(page, "preview")).toContainText(TWO);
    await expect(sync(page, "dialog")).not.toContainText(ONE);
  });
});

for (const { name, viewport } of DEVICES.filter(({ touch }) => touch)) {
  test.describe(`${name} account check`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });
    test("a 401 of the account check alone asks for the sign-in, not for a creation", async ({ page }, testInfo) => {
      const github = account();
      github.accounts.gho_renewed = "reader";
      github.nextToken = "gho_renewed";
      const posts = () => github.calls.filter((call) => call === "POST /gists").length;
      const marker = () => page.evaluate(() => localStorage.getItem("asterism:gist-create-pending:1"));
      await openSettings(page, github, { token: "gho_reader" });
      await openSync(page);
      await view(page, "none");
      github.loseCreateAnswer = true;
      await sync(page, "create").tap();
      await view(page, "unsure");
      github.gists = [];
      github.loseCreateAnswer = false;
      const kept = await marker();
      expect(kept).toMatch(/^unknown:/);

      github.refuseAccount = () => ({ status: 429, headers: {}, text: "{}" });
      await sync(page, "retry").tap();
      await view(page, "failed");
      await expect(sync(page, "state")).toContainText("請求上限");
      await expect(sync(page, "create")).toHaveCount(0);
      github.refuseAccount = () => "offline";
      await sync(page, "retry").tap();
      await expect(sync(page, "state")).toContainText("無法連線到 GitHub");

      github.refuseAccount = () => ({ status: 401, headers: {}, text: "{}" });
      await sync(page, "retry").tap();
      await expect(sync(page, "state")).toContainText("GitHub 登入已失效（401）");
      for (const gone of ["create", "create-anyway", "retry", "content"]) await expect(sync(page, gone)).toHaveCount(0);
      await expect(sync(page, "fix-token")).toBeInViewport();
      await expectLayout(page, "account check 401");
      await page.screenshot({ path: testInfo.outputPath("account-401.png") });
      expect([posts(), await marker()]).toEqual([1, kept]);

      github.refuseAccount = null;
      await sync(page, "fix-token").tap();
      await expect(sync(page, "unsure")).toBeVisible();
      expect([posts(), await marker()]).toEqual([1, kept]);

      // Another window repeats it first: the yes given here was for the earlier attempt.
      await sync(page, "create-anyway").tap();
      await page.evaluate(() => localStorage.setItem("asterism:gist-create-pending:1", "unknown:0b:1"));
      await sync(page, "create").tap();
      await expect(sync(page, "create-anyway")).toBeEnabled();
      await expect(sync(page, "create-anyway")).not.toBeChecked();
      await expect(sync(page, "create")).toHaveCount(0);
      expect([posts(), await marker()]).toEqual([1, "unknown:0b:1"]);
      await sync(page, "create-anyway").tap();
      await sync(page, "create").dblclick();
      await expect(sync(page, "done")).toBeVisible();
      expect([posts(), await marker()]).toEqual([2, null]);
    });
  });
  for (const step of ["preview", "creation"] as const) {
    test.describe(`${name} ${step}`, () => {
      test.use({ viewport, hasTouch: true, isMobile: true });
      test("a 401 offers the sign-in, and coming back only searches", async ({ page }, testInfo) => {
        const github = account(...(step === "preview" ? [gist(ONE)] : []));
        github.accounts.gho_renewed = "reader";
        github.nextToken = "gho_renewed";
        const refused = step === "preview" ? `GET /gists/${ONE}` : "POST /gists";
        await openSettings(page, github, { token: "gho_reader" });
        await openSync(page);
        await view(page, step === "preview" ? "one" : "none");
        github.refuse = ({ url, method = "GET" }) =>
          `${method} ${new URL(url).pathname}` === refused ? { status: 401, headers: {}, text: "{}" } : null;
        await sync(page, step === "preview" ? "preview-gist" : "create").tap();
        await view(page, "failed");
        await expect(sync(page, "state")).toContainText("GitHub 登入已失效（401）");
        await expect(sync(page, "retry")).toHaveCount(0);
        await expect(sync(page, "fix-token")).toBeInViewport();
        await expectLayout(page, `${step} 401`);
        await page.screenshot({ path: testInfo.outputPath(`${step}-401.png`) });

        github.refuse = null;
        github.codePending = true;
        const before = github.calls.length;
        await sync(page, "fix-token").tap();
        await expect(page.getByTestId("github-device-code")).toBeInViewport();
        await expect(page.locator("#settings-section-github")).toBeFocused();
        await page.goBack();
        await expect(page.getByTestId("gist-studio-open")).toBeFocused();
        expect(github.calls).toHaveLength(before);
        github.codePending = false;
        await view(page, step === "preview" ? "one" : "none");
        expect(github.calls.slice(before)).toEqual(["GET /gists"]);
        await expect(linkedId(page)).toHaveCount(0);
        expect(github.calls.filter((call) => !call.startsWith("GET "))).toEqual(step === "preview" ? [] : [refused]);

        // The next yes goes through, once.
        if (step === "preview") {
          await sync(page, "preview-gist").tap();
          await sync(page, "confirm").tap();
        } else await sync(page, "create").tap();
        await expect(sync(page, "done")).toBeVisible();
        expect(github.calls.filter((call) => !call.startsWith("GET ")))
          .toEqual(step === "preview" ? [`PATCH /gists/${ONE}`] : [refused, refused]);
      });
    });
  }
  for (const theme of ["light", "dark"]) {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
      test.describe(`${name} ${theme} ${locale}`, () => {
        test.use({ viewport, hasTouch: true, isMobile: true, locale });
        test("the first steps fit", async ({ page }, testInfo) => {
          const github = account();
          const state = stateWith();
          state.config.uiLanguage = locale;
          await openSettings(page, github, { token: "gho_reader", locale, state, theme });
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
          const shot = async (step: string) => {
            await expectLayout(page, `${locale} ${step}`);
            await page.screenshot({ path: testInfo.outputPath(`${step}.png`) });
          };
          github.refuse = () => ({ status: 401, headers: {}, text: "{}" });
          await openSync(page);
          await view(page, "failed");
          await shot("expired");
          await expect(sync(page, "dialog")).not.toContainText(/token|トークン|토큰/i);
          github.refuse = null;
          await sync(page, "close").click();
          await openSync(page);
          await view(page, "none");
          await sync(page, "advanced").locator("summary").click();
          await shot("none");
          github.gists = [gist(ONE), gist(TWO)];
          await sync(page, "create").click();
          await view(page, "many");
          await shot("many");
          // What a creation without an answer leaves behind after a reload.
          github.gists = [];
          await sync(page, "close").click();
          await page.evaluate(() => localStorage.setItem("asterism:gist-create-pending", "unknown:earlier"));
          await openSync(page);
          await view(page, "unsure");
          await expect(sync(page, "create")).toHaveCount(0);
          await shot("locked");
          await sync(page, "close").click();
          await page.evaluate(() => localStorage.setItem("asterism:gist-create-pending", "legacy:sq_1.0.0"));
          await openSync(page);
          await sync(page, "create-anyway").check();
          await expect(sync(page, "create")).toBeEnabled();
          await shot("legacy");
          await sync(page, "create-anyway").scrollIntoViewIfNeeded();
          await shot("legacy-yes");
          github.refuseAccount = () => ({ status: 403, headers: {}, text: "{}" });
          await sync(page, "create").click();
          await view(page, "failed");
          await shot("unnamed");
          await sync(page, "close").click();
          await page.evaluate(() => localStorage.removeItem("asterism:gist-create-pending"));
          github.refuseAccount = null;
          await openSync(page);
          await view(page, "none");
          github.refuseAccount = () => ({ status: 403, headers: {}, text: "{}" });
          await sync(page, "create").click();
          await view(page, "failed");
          await sync(page, "state").scrollIntoViewIfNeeded();
          await shot("not-sent");
          expect(github.calls.every((call) => call === "GET /gists")).toBe(true);
        });
      });
    }
  }
}

for (const { name, viewport, touch } of DEVICES) {
  test.describe(`${name} upload without an answer`, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch });
    test.setTimeout(90_000);

    for (const arrives of [true, false]) {
      test(`an overwrite that ${arrives ? "arrived" : "did not arrive"} is compared before another yes`, async ({ page }) => {
        const github = account(gist(ONE));
        const state = stateWith(LINKED);
        Object.assign(state.config, { autoGistSync: true });
        await openSettings(page, github, { token: "gho_reader", state });
        await expect(page.getByTestId("gist-auto-status")).toHaveAttribute("data-phase", "synced");
        // Another device writes after that, so an overwrite needs a yes of its own.
        github.gists[0].content = syncContent({
          decisions: [{ repo: "acme/other", status: "keep", decidedAt: "2026-02-01T00:00:00.000Z", note: "Other note", tags: [] }],
        });
        await openSync(page);
        const overwrite = async () => {
          await sync(page, "mode-push").click();
          await expect(sync(page, "confirm")).toBeDisabled();
          await sync(page, "acknowledge").check();
        };
        await overwrite();
        loseUpload(github, arrives);
        github.calls = [];
        await sync(page, "confirm").dblclick();
        await view(page, "failed");
        // One look at the gist, one upload.
        expect(github.calls).toEqual([`GET /gists/${ONE}`, `PATCH /gists/${ONE}`]);
        await expect(sync(page, "state")).toContainText("無法確認 Gist 是否已更新");
        await expect(sync(page, "state")).toContainText("可能已經更新");
        await expect(sync(page, "dialog")).not.toContainText("無法連線到 GitHub");
        await expect(sync(page, "state").locator("h3")).toBeFocused();
        for (const gone of ["confirm", "acknowledge", "preview"]) await expect(sync(page, gone)).toHaveCount(0);
        await expect(sync(page, "retry")).toHaveText("重新比對");
        await expectLayout(page, "lost overwrite");

        // Longer than automatic sync waits after an edit: nothing is sent by itself, open or closed.
        github.refuse = null;
        github.calls = [];
        await page.waitForTimeout(9_500);
        expect(github.calls).toEqual([]);
        await sync(page, "close").click();
        await expect(page.getByTestId("gist-studio-open")).toBeFocused();
        await openSync(page);
        await expect(sync(page, "preview")).toBeVisible();
        await page.reload();
        await page.locator('[data-testid="nav-settings"]:visible, [data-testid="nav-settings-mobile"]:visible').first().click();
        if (touch) await page.getByTestId("settings-mobile-gist").click();
        await openSync(page);
        await expect(sync(page, "preview")).toBeVisible();
        expect(uploadsOf(github)).toEqual([]);

        if (arrives) await expect(sync(page, "identical")).toBeVisible();
        else {
          await expect(sync(page, "mode-merge").getByRole("radio")).toBeChecked();
          await overwrite();
        }
        await sync(page, "confirm").click();
        await expect(sync(page, "done")).toBeVisible();
        expect(uploadsOf(github)).toEqual([`PATCH /gists/${ONE}`]);
        expect(github.gists[0].content).toContain("Local note");
        expect(github.gists[0].content).not.toContain("Other note");
      });
    }

    test("nothing was sent when the check before the upload fails, and the yes still counts", async ({ page }) => {
      const github = account(gist(ONE));
      await openSettings(page, github, { token: "gho_reader", state: stateWith(LINKED) });
      await openSync(page);
      await expect(sync(page, "preview")).toBeVisible();
      github.refuse = () => "offline";
      await sync(page, "confirm").click();
      await expect(sync(page, "problem")).toContainText("還沒有上傳任何內容");
      expect(uploadsOf(github)).toEqual([]);
      github.refuse = null;
      await sync(page, "confirm").click();
      await expect(sync(page, "done")).toBeVisible();
      expect(uploadsOf(github)).toHaveLength(1);
    });

    test("a renewed sign-in after a lost answer searches once and writes nothing before a yes", async ({ page }) => {
      const github = account(gist(ONE));
      github.accounts.gho_renewed = "reader";
      github.nextToken = "gho_renewed";
      await openSettings(page, github, { token: "gho_reader", state: stateWith(LINKED) });
      await openSync(page);
      await expect(sync(page, "preview")).toBeVisible();
      loseUpload(github);
      await sync(page, "confirm").click();
      await view(page, "failed");
      github.refuse = () => ({ status: 401, headers: {}, text: "{}" });
      await sync(page, "retry").click();
      await expect(sync(page, "state")).toContainText("GitHub 登入已失效（401）");
      github.refuse = null;
      github.calls = [];
      await sync(page, "fix-token").click();
      await expect(sync(page, "identical")).toBeVisible();
      expect(github.calls).toEqual(["GET /gists", `GET /gists/${ONE}`]);
      expect(uploadsOf(github)).toEqual([]);
      // The same account keeps its link, but a new sign-in has to prove once that it may write.
      await sync(page, "confirm").click();
      await expect(sync(page, "done")).toBeVisible();
      await expect(sync(page, "id")).toHaveText(ONE);
      expect(uploadsOf(github)).toEqual([`PATCH /gists/${ONE}`]);
    });

    for (const upload of ["taken", "refused", "lost"] as const) {
      test(`a reading queue that was not stored is reported and brought back, upload ${upload}`, async ({ page }) => {
        const github = account(withQueue());
        await openSettings(page, github, { token: "gho_reader", state: stateWith(LINKED) });
        await openSync(page);
        await expect(sync(page, "preview")).toBeVisible();
        await failQueue(page);
        if (upload === "lost") loseUpload(github);
        if (upload === "refused") {
          github.refuse = ({ method }) => (method === "PATCH" ? { status: 404, headers: {}, text: "{}" } : null);
        }
        await sync(page, "confirm").click();
        const shown = sync(page, { taken: "not-stored", refused: "problem", lost: "local" }[upload]);
        await expect(shown).toContainText("只存下一部分");
        await expect(sync(page, "dialog")).not.toContainText(/合併結果已存在|已合併/);
        await expectLayout(page, `queue not stored, ${upload}`);
        expect(github.gists[0].content.includes("Local note")).toBe(upload !== "refused");

        // A reload shows what was really kept: the notes, not the queue. It also ends the fault.
        github.refuse = null;
        await page.reload();
        expect(await storedQueue(page)).not.toContain("acme/queued");
        await page.locator('[data-testid="nav-settings"]:visible, [data-testid="nav-settings-mobile"]:visible').first().click();
        if (touch) await page.getByTestId("settings-mobile-gist").click();
        await openSync(page);
        await expect(sync(page, "table").locator('[data-section="readingQueue"]')).toBeVisible();
        await sync(page, "confirm").click();
        await expect(sync(page, "done")).toContainText("已合併");
        await expect(sync(page, "not-stored")).toHaveCount(0);
        expect(await storedQueue(page)).toContain("acme/queued");
        for (const text of ["Local note", "Remote note", "Remote goal"]) expect(github.gists[0].content).toContain(text);
      });
    }

    for (const [name, refused, upload, local] of [
      ["density refused, goal stored", [DENSITY], "refused", "只存下一部分"],
      ["density stored, goal refused", [GOALS], "refused", "只存下一部分"],
      ["both refused", [DENSITY, GOALS], "refused", "沒有存進這台裝置"],
      ["both stored", [], "refused", "合併結果已存在這台裝置"],
      ["density refused, goal stored", [DENSITY], "lost", "只存下一部分"],
      ["density refused, goal stored", [DENSITY], "taken", "只存下一部分"],
    ] as const) {
      test(`two preferences are reported one by one, ${name}, upload ${upload}`, async ({ page }) => {
        const before = { "lists.density": "comfortable", "goals.newStars": 5 };
        const github = account(gist(ONE, {
          content: syncContent({ preferences: { ...before, "lists.density": "compact", "goals.newStars": 17 } }),
        }));
        // Both sides agreed on `before`; since then another device changed the two preferences.
        const state = { ...stateWith(LINKED), gistSyncMeta: { companions: { preferences: before } } };
        await openSettings(page, github, { token: "gho_reader", state });
        await openSync(page);
        await expect(sync(page, "table").locator('[data-section="preferences"]')).toBeVisible();
        await failStorage(page, ...refused);
        if (upload === "lost") loseUpload(github);
        if (upload === "refused") {
          github.refuse = ({ method }) => (method === "PATCH" ? { status: 403, headers: {}, text: "{}" } : null);
        }
        await sync(page, "confirm").click();
        await expect(sync(page, upload === "taken" ? "not-stored" : "local")).toContainText(local);
        await expectLayout(page, `${name}, ${upload}`);
        expect(uploadsOf(github)).toHaveLength(1);
        // The answer of GitHub is a separate matter.
        expect(github.gists[0].content.includes("Local note")).toBe(upload !== "refused");

        const kept = {
          density: (refused as readonly string[]).includes(DENSITY) ? "comfortable" : "compact",
          newStars: (refused as readonly string[]).includes(GOALS) ? 5 : 17,
        };
        github.refuse = null;
        await page.reload();
        expect(await storedPreferences(page)).toEqual(kept);
        await page.locator('[data-testid="nav-settings"]:visible, [data-testid="nav-settings-mobile"]:visible').first().click();
        if (touch) await page.getByTestId("settings-mobile-gist").click();
        await openSync(page);
        await expect(sync(page, "confirm")).toBeVisible();
        // Comparing again writes nothing; the yes after it brings what was left.
        expect(uploadsOf(github)).toHaveLength(1);
        await sync(page, "confirm").click();
        await expect(sync(page, "done")).toBeVisible();
        await expect(sync(page, "not-stored")).toHaveCount(0);
        expect(await storedPreferences(page)).toEqual({ density: "compact", newStars: 17 });
        expect(JSON.parse(github.gists[0].content).preferences).toMatchObject({ "lists.density": "compact", "goals.newStars": 17 });
        expect(github.gists[0].content).toContain("Local note");
      });
    }

    for (const [name, refused, kept] of [
      ["density", DENSITY, { density: "comfortable", newStars: 17 }],
      ["weekly goal", GOALS, { density: "compact", newStars: 5 }],
    ] as const) {
      for (const upload of ["taken", "refused", "lost"] as const) {
        test(`the ${name} refused, compared again on the same page, upload ${upload}`, async ({ page }) => {
          const before = { "lists.density": "comfortable", "goals.newStars": 5 };
          const wanted = { "lists.density": "compact", "goals.newStars": 17 };
          const github = account(gist(ONE, { content: syncContent({ preferences: wanted }) }));
          const inGist = () => JSON.parse(github.gists[0].content).preferences;
          await openSettings(page, github, {
            token: "gho_reader", state: { ...stateWith(LINKED), gistSyncMeta: { companions: { preferences: before } } },
          });
          await openSync(page);
          await expect(sync(page, "preview")).toBeVisible();
          await failStorage(page, refused);
          if (upload === "lost") loseUpload(github);
          if (upload === "refused") {
            github.refuse = ({ method }) => (method === "PATCH" ? { status: 403, headers: {}, text: "{}" } : null);
          }
          await sync(page, "confirm").click();
          await expect(sync(page, upload === "taken" ? "not-stored" : "local")).toContainText("只存下一部分");
          expect(await storedPreferences(page)).toEqual(kept);
          github.refuse = null;

          const again = async () => {
            const sent = uploadsOf(github).length;
            await page.keyboard.press("Escape");
            await expect(sync(page, "dialog")).toHaveCount(0);
            await openSync(page);
            await expect(sync(page, "table").locator('[data-section="preferences"]')).toBeVisible();
            expect(uploadsOf(github)).toHaveLength(sent);
            await sync(page, "confirm").click();
            await expect(sync(page, "done")).toBeVisible();
            expect(uploadsOf(github)).toHaveLength(sent + 1);
          };
          // Still full: the screen shows the merged value, which is no reason to call it stored.
          await again();
          await expect(sync(page, "not-stored")).toBeVisible();
          await expect(sync(page, "done")).not.toContainText("已合併");
          await expectLayout(page, `${name} refused twice, ${upload}`);
          expect(await storedPreferences(page)).toEqual(kept);

          await healStorage(page);
          await again();
          await expect(sync(page, "done")).toContainText("已合併");
          await expect(sync(page, "not-stored")).toHaveCount(0);
          expect(await storedPreferences(page)).toEqual({ density: "compact", newStars: 17 });
          expect(uploadsOf(github)).toHaveLength(3);

          await page.reload();
          await page.locator('[data-testid="nav-settings"]:visible, [data-testid="nav-settings-mobile"]:visible').first().click();
          if (touch) await page.getByTestId("settings-mobile-gist").click();
          await openSync(page);
          await expect(sync(page, "identical")).toBeVisible();
          expect(await storedPreferences(page)).toEqual({ density: "compact", newStars: 17 });
          expect(inGist()).toMatchObject(wanted);
          expect(uploadsOf(github)).toHaveLength(3);
        });
      }
    }
  });
}

const APPEARANCE = "asterism:appearance-preferences";
/** Two real tabs of one browser: the first was refused once, the second stores its choice after that. */
test.describe("another tab chose after this one was refused", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.setTimeout(90_000);
  const agreed = { "appearance.accent": "ink", "appearance.motion": "system", "goals.newStars": 5 };
  const pick = async (page: Page, option: string) => {
    const choice = page.getByTestId("appearance-studio").locator(`[data-option="${option}"]`);
    await choice.click();
    await expect(choice).toHaveAttribute("aria-checked", "true");
  };
  const stored = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), APPEARANCE);
  const sharedBase = (page: Page) => page.evaluate(() =>
    JSON.parse(localStorage.getItem("test:native-state") ?? "{}").state?.gistSyncMeta?.companions?.preferences);

  for (const [name, here, there, accent, motion] of [
    ["an edit taken back", ["rose", "ink"], ["rose"], "rose", "system"],
    ["an edit of the motion", ["reduce"], ["rose"], "rose", "reduce"],
    ["an edit the other tab went past and back", ["rose"], ["cobalt", "ink"], "ink", "system"],
  ] as const) {
    for (const way of ["manual", "automatic"] as const) {
      test(`${way} sync keeps that choice, after ${name}`, async ({ page, context }) => {
        const github = account(gist(ONE, {
          content: syncContent({ preferences: { ...agreed, ...(way === "manual" && { "goals.newStars": 17 }) } }),
        }));
        const inGist = () => JSON.parse(github.gists[0].content).preferences;
        const state = { ...stateWith(LINKED), gistSyncMeta: { companions: { preferences: agreed } } };
        Object.assign(state.config, { autoGistSync: way === "automatic" });
        await openSettings(page, github, { token: "gho_reader", state });
        const status = page.getByTestId("gist-auto-status");
        if (way === "automatic") await expect(status).toHaveAttribute("data-phase", "synced");

        // The other tab has no connection, so whatever reaches the gist comes from the first one.
        const offline = account(gist(ONE));
        offline.refuse = () => "offline";
        const other = await context.newPage();
        await openSettings(other, offline, { token: "gho_reader", state });

        await page.bringToFront();
        github.calls = [];
        await failStorage(page, APPEARANCE);
        const before = await stored(page);
        for (const option of here) await pick(page, option);
        expect(await stored(page)).toEqual(before);
        await healStorage(page);
        await other.bringToFront();
        for (const option of there) await pick(other, option);
        const chosen = await stored(other);
        await page.bringToFront();

        if (way === "manual") {
          await openSync(page);
          await expect(sync(page, "table")).toBeVisible();
          // Comparing writes neither here nor there.
          expect(uploadsOf(github)).toEqual([]);
          expect(await stored(page)).toEqual(chosen);
          await sync(page, "confirm").click();
          await expect(sync(page, "done")).toBeVisible();
          await expect(sync(page, "not-stored")).toHaveCount(0);
        } else {
          await expect.poll(() => uploadsOf(github).length, { timeout: 25_000 }).toBeGreaterThan(0);
          await expect(status).toHaveAttribute("data-phase", "synced");
        }
        const check = async () => {
          expect(await stored(page)).toMatchObject({ accent, motion });
          expect(inGist()).toMatchObject({ "appearance.accent": accent, "appearance.motion": motion });
          expect(uploadsOf(github)).toHaveLength(1);
        };
        await check();
        await expect.poll(() => sharedBase(page)).toMatchObject({ "appearance.accent": accent, "appearance.motion": motion });

        await other.close();
        await page.reload();
        await page.getByTestId("nav-settings").click();
        if (way === "manual") {
          await openSync(page);
          await expect(sync(page, "identical")).toBeVisible();
        } else await expect(status).toHaveAttribute("data-phase", "synced");
        await check();
      });
    }
  }
});

/** One of two preferences was stored; then the reader goes back to the value from before the merge. */
test.describe("the value from before a partial merge is chosen again", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.setTimeout(90_000);
  const agreed = { "appearance.accent": "ink", "goals.newStars": 5 };
  const pick = async (page: Page, option: string) => {
    const choice = page.getByTestId("appearance-studio").locator(`[data-option="${option}"]`);
    await choice.click();
    await expect(choice).toHaveAttribute("aria-checked", "true");
  };
  const stored = (page: Page) => page.evaluate(([look, goals]) => ({
    accent: JSON.parse(localStorage.getItem(look) ?? "{}").accent ?? "ink",
    newStars: JSON.parse(localStorage.getItem(goals) ?? "{}").newStars ?? 5,
  }), [APPEARANCE, GOALS]);

  for (const [name, refused, kept] of [
    ["the accent was stored", GOALS, { accent: "rose", newStars: 5 }],
    ["the accent was refused", APPEARANCE, { accent: "ink", newStars: 17 }],
  ] as const) {
    for (const where of ["here", "in another tab"] as const) {
      for (const way of ["manual", "automatic"] as const) {
        test(`${name}, ${where}, ${way} sync`, async ({ page, context }) => {
          const github = account(gist(ONE, {
            content: syncContent({ preferences: { "appearance.accent": "rose", "goals.newStars": 17 } }),
          }));
          const inGist = () => JSON.parse(github.gists[0].content).preferences;
          const state = { ...stateWith(LINKED), gistSyncMeta: { companions: { preferences: agreed } } };
          await openSettings(page, github, { token: "gho_reader", state });
          await openSync(page);
          await expect(sync(page, "preview")).toBeVisible();
          await failStorage(page, refused);
          await sync(page, "confirm").click();
          await expect(sync(page, "not-stored")).toContainText("只存下一部分");
          expect(await stored(page)).toEqual(kept);
          expect(uploadsOf(github)).toHaveLength(1);
          await page.keyboard.press("Escape");
          await healStorage(page);

          if (where === "here") await pick(page, "ink");
          else {
            const offline = account(gist(ONE));
            offline.refuse = () => "offline";
            const other = await context.newPage();
            await openSettings(other, offline, { token: "gho_reader", state });
            if (refused === APPEARANCE) await pick(other, "cobalt");
            await pick(other, "ink");
            await other.close();
            await page.bringToFront();
          }
          expect(await stored(page)).toEqual({ ...kept, accent: "ink" });

          if (way === "manual") {
            await openSync(page);
            await expect(sync(page, "table")).toBeVisible();
            // Comparing sends nothing: the old yes is used up, and this needs its own.
            expect(uploadsOf(github)).toHaveLength(1);
            await sync(page, "confirm").click();
            await expect(sync(page, "done")).toBeVisible();
            await expect(sync(page, "not-stored")).toHaveCount(0);
          } else {
            await page.getByTestId("gist-auto-sync-switch").check();
            await expect(page.getByTestId("gist-auto-status")).toHaveAttribute("data-phase", "synced");
          }
          // Whatever the sync brought, it did not undo the choice.
          const settled = { accent: "ink", newStars: 17 };
          await expect.poll(() => stored(page)).toEqual(settled);
          if (way === "manual") {
            expect(inGist()).toMatchObject({ "appearance.accent": "ink", "goals.newStars": 17 });
            expect(uploadsOf(github)).toHaveLength(2);
          }
          await page.reload();
          await page.getByTestId("nav-settings").click();
          if (way === "manual") {
            await openSync(page);
            await expect(sync(page, "identical")).toBeVisible();
          } else await expect(page.getByTestId("gist-auto-status")).toHaveAttribute("data-phase", "synced");
          expect(await stored(page)).toEqual(settled);
        });
      }
    }
  }
});

const UNREADABLE = {
  "zh-TW": "讀不到這台裝置的介面偏好",
  "zh-CN": "读不到这台设备的界面偏好",
  en: "could not read the preferences",
  ja: "この端末の表示設定を読み取れない",
  ko: "이 기기의 환경설정을 읽지 못해",
};
for (const { name, viewport, touch } of DEVICES) {
  for (const theme of ["light", "dark"]) {
    test.describe(`${name} ${theme} unreadable preferences`, () => {
      test.use({ viewport, hasTouch: touch, isMobile: touch });
      for (const [locale, text] of Object.entries(UNREADABLE)) {
        test(`stop the comparison in ${locale}`, async ({ page }) => {
          const github = account(withQueue());
          const state = stateWith(LINKED);
          state.config.uiLanguage = locale;
          await openSettings(page, github, { token: "gho_reader", locale, theme, state });
          await page.evaluate((key) => {
            const getItem = Storage.prototype.getItem;
            Storage.prototype.getItem = function (name) {
              if (name === key) throw new DOMException("blocked", "SecurityError");
              return getItem.call(this, name);
            };
          }, DENSITY);
          await openSync(page);
          await view(page, "failed");
          await expect(sync(page, "state")).toContainText(text);
          await expect(sync(page, "retry")).toBeVisible();
          await expect(sync(page, "confirm")).toHaveCount(0);
          await expectLayout(page, `${locale} unreadable`);
          expect(uploadsOf(github)).toEqual([]);
        });
      }
    });
  }
}

const UNCLEAR = {
  "zh-TW": ["可能已經更新", "只存下一部分", "沒有存進這台裝置"],
  "zh-CN": ["可能已经更新", "只存下一部分", "没有存进这台设备"],
  en: ["may already be updated", "saved only part", "was not saved on this device"],
  ja: ["更新済みの可能性", "一部だけ", "この端末に保存されておらず"],
  ko: ["이미 업데이트되었을 수", "일부만", "이 기기에 저장되지 않아"],
};
for (const { name, viewport, touch } of DEVICES) {
  for (const theme of ["light", "dark"]) {
    test.describe(`${name} ${theme} unclear results`, () => {
      test.use({ viewport, hasTouch: touch, isMobile: touch });
      for (const [locale, [arrived, partly, notAtAll]] of Object.entries(UNCLEAR)) {
        test(`say so in ${locale}`, async ({ page }, testInfo) => {
          const github = account(withQueue());
          const state = stateWith(LINKED);
          state.config.uiLanguage = locale;
          await openSettings(page, github, { token: "gho_reader", locale, theme, state });
          await openSync(page);
          await expect(sync(page, "preview")).toBeVisible();
          await failQueue(page);
          loseUpload(github);
          await sync(page, "confirm").click();
          await expect(sync(page, "state")).toContainText(arrived);
          await expect(sync(page, "local")).toContainText(partly);
          await expectLayout(page, `${locale} lost`);
          await page.screenshot({ path: testInfo.outputPath("lost.png") });

          github.refuse = null;
          await sync(page, "retry").click();
          await sync(page, "confirm").click();
          // The notes are here since the first try; only the queue was left, and it failed again.
          await expect(sync(page, "not-stored")).toContainText(notAtAll);
          await expectLayout(page, `${locale} not stored`);
          await page.screenshot({ path: testInfo.outputPath("not-stored.png") });
        });
      }
    });
  }
}
