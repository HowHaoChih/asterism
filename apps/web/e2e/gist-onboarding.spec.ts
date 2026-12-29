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
          await expect(sync(page, "problem")).toBeVisible();
          await sync(page, "problem").scrollIntoViewIfNeeded();
          await shot("not-sent");
          expect(github.calls.every((call) => call === "GET /gists")).toBe(true);
        });
      });
    }
  }
}
