import { expect, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/**
 * Gist sync on the rendered page, with a fake `api.github.com/gists` that lives in this file: no
 * request ever leaves the machine. Two browser contexts stand for two devices.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const GIST_ID = "0123456789abcdef0123456789abcdef";
const FILE = "asterism-sync-v1.json";
const TOKEN = `ghp_${"e".repeat(36)}`;
const LLM_KEY = `sk-ant-api03-${"f".repeat(40)}`;
const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-02-01T00:00:00.000Z";
const LONG = `${"o".repeat(39)}/${"r".repeat(90)}`;

interface Call {
  method: string;
  url: string;
  auth: string;
  body: string;
  etag?: string;
}

/** One account with at most one gist. */
class FakeGists {
  content: string | null = null;
  isPublic = false;
  revision = 0;
  calls: Call[] = [];
  /** Answers instead of the gist. */
  refuse: ((method: string) => number | null) | null = null;

  get payload() {
    return JSON.parse(this.content!);
  }
  get etag() {
    return `W/"${this.revision}-${this.isPublic}"`;
  }
  put(over: object) {
    this.revision += 1;
    this.content = JSON.stringify({
      schemaVersion: 1,
      updatedAt: T2,
      tastemakers: [],
      removedTastemakers: [],
      excludedTastemakers: [],
      decisions: [],
      decisionAnnotations: [],
      tasteMemory: { summary: "", preferences: [], updatedAt: T1 },
      collections: [],
      usageStatus: [],
      ...over,
    });
  }
  answer(call: Call): { status: number; body?: unknown } {
    this.calls.push(call);
    const status = this.refuse?.(call.method);
    if (status) return { status, body: { message: "refused" } };
    if (call.method === "GET" && call.url.includes("/gists?")) {
      const files = { [FILE]: { filename: FILE } };
      const gist = { id: GIST_ID, owner: { id: 1 }, public: this.isPublic, description: "", created_at: T1, updated_at: T2, files };
      return { status: 200, body: this.content === null ? [] : [gist] };
    }
    if (call.method === "GET") {
      if (this.content === null) return { status: 404, body: {} };
      if (call.etag === this.etag) return { status: 304 };
    } else {
      this.revision += 1;
      this.content = JSON.parse(call.body).files[FILE].content;
    }
    return {
      status: call.method === "POST" ? 201 : 200,
      body: {
        id: GIST_ID,
        owner: { id: 1 },
        public: this.isPublic,
        html_url: `https://gist.github.com/${GIST_ID}`,
        files: { [FILE]: { content: this.content } },
      },
    };
  }
}

let outside: string[] = [];
let pageErrors: string[] = [];
test.beforeEach(() => {
  outside = [];
  pageErrors = [];
});
test.afterEach(() => {
  expect(outside, "nothing but the stubbed gist endpoint").toEqual([]);
  expect(pageErrors, "the page must not throw").toEqual([]);
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH",
  "access-control-expose-headers": "*",
};

async function connect(page: Page, gists: FakeGists): Promise<void> {
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = request.url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname, origin } = new URL(url);
    if (LOCAL_HOSTS.includes(hostname)) {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
    }
    if (/^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/.test(url)) return route.abort();
    // Asked right before a creation: whose it is.
    if (url === "https://api.github.com/user") {
      return request.method() === "OPTIONS"
        ? route.fulfill({ status: 204, headers: CORS })
        : route.fulfill({ headers: CORS, json: { login: "reader", id: 1 } });
    }
    if (origin === "https://api.github.com" && /^\/gists(\/[0-9a-f]+)?$/.test(pathname)) {
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      const { status, body } = gists.answer({
        method: request.method(),
        url,
        auth: request.headers().authorization ?? "",
        body: request.postData() ?? "",
        etag: request.headers()["if-none-match"],
      });
      const headers = { ...CORS, etag: gists.etag };
      return route.fulfill(status === 304 ? { status, headers } : { status, headers, json: body });
    }
    outside.push(`${request.method()} ${url}`);
    return route.abort();
  });
}

const star = (fullName: string) => ({
  fullName,
  description: "A project",
  language: "Rust",
  stars: 900,
  topics: ["cli"],
  createdAt: T1,
  pushedAt: T1,
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});
const kept = (repo: string, note: string, tags: string[] = []) => ({
  [repo]: { repo, decision: "keep", decidedAt: T1, note, tags },
});

interface Seed {
  decisions?: object;
  gistId?: string;
  token?: string;
  llmKey?: string;
  queue?: Array<{ fullName: string; goalNote: string }>;
  locale?: string;
  theme?: "light" | "dark";
}

/** Opens the app as one device with its own data, on the Settings page. */
async function openSettings(page: Page, gists: FakeGists, seed: Seed = {}): Promise<void> {
  const { decisions = {}, gistId, token = TOKEN, llmKey = LLM_KEY, queue = [], locale = "zh-TW", theme = "light" } = seed;
  await connect(page, gists);
  const repos = ["acme/engine", "acme/parser", LONG];
  const state = {
    demoSeed: false,
    config: {
      mode: "live",
      me: "reader",
      uiLanguage: locale,
      tastemakers: [],
      ...(gistId && { gistSync: { gistId, ownerId: 1, writeVerified: true, lastSyncedAt: T1, lastDirection: "push" } }),
    },
    repos: Object.fromEntries(repos.map((name) => [name, star(name)])),
    events: repos.map((repo) => ({ login: "reader", repo, starredAt: T1, starsWhenSeen: 900 })),
    decisions,
  };
  await page.addInitScript(
    (entries) => {
      for (const [key, value] of Object.entries(entries)) if (value) localStorage.setItem(key, value);
    },
    {
      asterism_v2_state_fallback: JSON.stringify(state),
      asterism_theme: theme,
      asterism_ui_language: locale,
      asterism_secret_github_token: token,
      asterism_secret_llm_api_key: llmKey,
      "asterism:reading-queue": JSON.stringify(
        queue.map((item) => ({ ...item, status: "queued", addedAt: T1, updatedAt: T1 })),
      ),
    },
  );
  await page.goto("/");
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-settings-mobile" : "nav-settings").click();
  if (phone) await page.getByTestId("settings-mobile-gist").click();
  await expect(page.getByTestId("gist-studio")).toBeVisible();
}

const sync = (page: Page, name: string) => page.getByTestId(`gist-sync-${name}`);

async function openDialog(page: Page): Promise<void> {
  await page.getByTestId("gist-studio-open").click();
  await expect(sync(page, "dialog")).toBeVisible();
}

/** Compares the gist with this id, which the search may or may not have listed. */
async function enterId(page: Page, reference: string): Promise<void> {
  const field = sync(page, "reference");
  await expect(sync(page, "advanced")).toBeVisible();
  if (!(await field.isVisible())) await sync(page, "advanced").locator("summary").click();
  await field.fill(reference);
  await sync(page, "check").click();
}

const cells = (page: Page, section: string) =>
  sync(page, "table").locator(`tr[data-section="${section}"] td`).allTextContents();

/** Everything in the dialog stays inside the screen, and nothing is cut off. */
async function expectFits(page: Page, where: string): Promise<void> {
  await settle(page);
  const report = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const dialog = document.querySelector<HTMLElement>('[data-testid="gist-sync-dialog"]')!;
    const nodes = [dialog, ...dialog.querySelectorAll<HTMLElement>("*:not(.sr-only)")];
    const name = (el: HTMLElement) => `${el.tagName} ${el.textContent?.slice(0, 40)}`;
    return {
      page: document.documentElement.scrollWidth - width,
      outside: nodes
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.left < -0.5 || box.right > width + 0.5);
        })
        .map(name),
      // A text field scrolls a long address itself; how much fits depends on the fonts installed.
      clipped: nodes
        .filter((el) => el.tagName !== "INPUT" && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map(name),
      tall: dialog.getBoundingClientRect().height > innerHeight,
    };
  });
  expect(report, where).toEqual({ page: 0, outside: [], clipped: [], tall: false });
}

/** Runs a second device beside the one of the test. */
async function onSecondDevice(
  browser: Browser,
  options: BrowserContextOptions,
  work: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext(options);
  try {
    await work(await context.newPage());
  } finally {
    await context.close();
  }
}

for (const device of [
  { name: "1440px", viewport: { width: 1440, height: 900 }, touch: false },
  { name: "390px", viewport: { width: 390, height: 844 }, touch: true },
]) {
  test.describe(device.name, () => {
    const options = { viewport: device.viewport, hasTouch: device.touch, isMobile: device.touch };
    test.use(options);

    for (const theme of ["light", "dark"] as const) {
      test(`auto-sync checks, merges and batches note edits in ${theme} theme`, async ({ page }, testInfo) => {
        const gists = new FakeGists();
        const note = (text: string, decidedAt = T1) =>
          ({ repo: "acme/engine", status: "keep", decidedAt, note: text, tags: [] });
        gists.put({ decisions: [note("Original note")] });
        await page.clock.install({ time: new Date("2026-07-01T12:00:00Z") });
        await page.addInitScript(() => {
          const original = IDBObjectStore.prototype.put;
          let stateWrites = 0;
          IDBObjectStore.prototype.put = function (value, key) {
            if (this.name === "state") stateWrites += 1;
            return original.call(this, value, key);
          };
          Object.defineProperty(window, "gistTestStateWrites", { get: () => stateWrites });
        });
        const stateWrites = () => page.evaluate(() => Reflect.get(window, "gistTestStateWrites"));
        await openSettings(page, gists, {
          gistId: GIST_ID, decisions: kept("acme/engine", "Original note"), locale: "en", theme, llmKey: "",
        });
        const toggle = page.getByTestId("gist-auto-sync-switch");
        const status = page.getByTestId("gist-auto-status");
        const lastSync = page.getByTestId("gist-auto-last-sync");
        const lastCheck = page.getByTestId("gist-auto-last-check");
        const focus = () => page.evaluate(() => {
          window.dispatchEvent(new Event("focus"));
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await expect(toggle).not.toBeChecked();
        expect(gists.calls).toHaveLength(0);
        await toggle.check();
        await expect(status).toHaveAttribute("data-phase", "synced");
        const firstCheck = await lastCheck.innerText();
        const firstSync = await lastSync.innerText();
        await page.clock.fastForward(31_000);
        const writes = await stateWrites();
        const unchanged = page.waitForResponse((response) => response.url().endsWith(GIST_ID) && response.status() === 304);
        await focus();
        await unchanged;
        await expect(lastCheck).not.toHaveText(firstCheck);
        await expect(status).toHaveAttribute("data-phase", "synced");
        await focus();
        await page.clock.fastForward(1_000);
        expect(await stateWrites()).toBe(writes);
        await expect(lastSync).toHaveText(firstSync);
        expect(gists.calls.map((call) => call.etag)).toEqual(['"asterism-fresh"', gists.etag]);

        gists.put({ decisions: [note("Updated from another device", T2)] });
        await page.clock.fastForward(30_000);
        await focus();
        await expect(lastSync).not.toHaveText(firstSync);
        await expect(status).toHaveAttribute("data-phase", "synced");
        expect(gists.calls.map((call) => call.method)).toEqual(["GET", "GET", "GET"]);

        const nav = device.touch ? "nav-library-mobile" : "nav-library";
        await page.getByTestId(nav).click();
        await page.locator('.library-row[data-repo="acme/engine"] .library-row-name').click();
        const drawer = page.getByTestId("triage-drawer");
        const editor = drawer.getByTestId("drawer-notes").locator("textarea");
        await expect(editor).toHaveValue("Updated from another device");
        await editor.fill("First edit");
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        await page.clock.runFor(4_000);
        await page.locator('.library-row[data-repo="acme/engine"] .library-row-name').click();
        await editor.fill("Final edit");
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        await page.clock.fastForward(5_000);
        expect(gists.calls.filter((call) => call.method === "PATCH")).toHaveLength(0);
        await page.clock.fastForward(8_000);
        await expect.poll(() => gists.payload.decisions[0].note).toBe("Final edit");
        expect(gists.calls.filter((call) => call.method === "PATCH")).toHaveLength(1);

        await page.getByTestId(device.touch ? "nav-settings-mobile" : "nav-settings").click();
        if (device.touch) await page.getByTestId("settings-mobile-gist").click();
        await expect(toggle).toBeChecked();
        await openDialog(page);
        await expect(page.getByTestId("gist-dialog-auto-sync-switch")).toBeChecked();
        await expectFits(page, `auto-sync ${theme}`);
        await sync(page, "dialog").screenshot({ path: testInfo.outputPath("auto-sync.png"), animations: "disabled" });
      });
    }

    for (const theme of ["light", "dark"] as const) {
      test(`resolves conflicts one by one and logs the sync in ${theme} theme`, async ({ page }, testInfo) => {
        const gists = new FakeGists();
        const row = (repo: string, note: string, tags: string[]) =>
          ({ repo, status: "keep", decidedAt: T1, note, tags });
        gists.put({
          decisions: [row("acme/engine", "Engine from the Gist", ["remote-tag"]), row(LONG, "R".repeat(200), [])],
        });
        await openSettings(page, gists, {
          gistId: GIST_ID,
          decisions: { ...kept("acme/engine", "Engine here", ["local-tag"]), ...kept(LONG, "L".repeat(200)) },
          locale: "en",
          theme,
        });
        await openDialog(page);
        const conflicts = sync(page, "conflicts").getByTestId("gist-conflict");
        await expect(conflicts).toHaveCount(3);
        const notes = conflicts.and(page.locator('[data-section="notes"]')).filter({ hasText: "acme/engine" });
        // The dialog may still be sliding in, so both sides are measured in one frame after that.
        await settle(page);
        const [here, there] = await notes.evaluate((card) => ["local", "remote"].map((side) => {
          const { y, height } = card.querySelector(`[data-side="${side}"]`)!.getBoundingClientRect();
          return { y, height };
        }));
        // Side by side on a desktop, one above the other on a phone.
        if (device.touch) expect(there.y).toBeGreaterThanOrEqual(here.y + here.height);
        else expect(Math.abs(there.y - here.y)).toBeLessThanOrEqual(1);
        await expectFits(page, `conflicts ${theme}`);
        await page.getByTestId("gist-conflict-all-remote").click();
        await expect(sync(page, "chosen")).toContainText("3");
        await page.getByTestId("gist-conflict-all-both").click();
        await expect(sync(page, "effects")).toBeVisible();
        await notes.getByTestId("gist-conflict-local").click();
        await sync(page, "dialog").screenshot({ path: testInfo.outputPath("conflicts.png"), animations: "disabled" });
        await sync(page, "confirm").click();
        await expect(sync(page, "done")).toBeVisible();
        const engine = gists.payload.decisions.find((d: { repo: string }) => d.repo === "acme/engine");
        expect(engine).toMatchObject({ note: "Engine here", tags: ["local-tag", "remote-tag"] });
        await sync(page, "history").locator("summary").click();
        await expect(sync(page, "history").locator('li[data-trigger="manual"]')).toHaveCount(1);
        await expectFits(page, `history ${theme}`);
        await sync(page, "finish").click();
        await expect(page.getByTestId("gist-health-pending")).toHaveText("Nothing waiting to upload");
        await page.getByTestId("gist-health-history").click();
        await expect(sync(page, "history").locator("li").first()).toBeVisible();
      });

      test(`keeps offline edits across a reload and waits for confirmation in ${theme} theme`, async ({ page, context }, testInfo) => {
        const gists = new FakeGists();
        gists.put({ decisions: [{ repo: "acme/engine", status: "keep", decidedAt: T1, note: "Start", tags: [] }] });
        await page.clock.install({ time: new Date("2026-07-01T12:00:00Z") });
        await openSettings(page, gists, {
          gistId: GIST_ID, decisions: kept("acme/engine", "Start"), locale: "en", theme, llmKey: "",
        });
        await page.getByTestId("gist-auto-sync-switch").check();
        const status = page.getByTestId("gist-auto-status");
        await expect(status).toHaveAttribute("data-phase", "synced");

        await context.setOffline(true);
        await page.getByTestId(device.touch ? "nav-library-mobile" : "nav-library").click();
        await page.locator('.library-row[data-repo="acme/engine"] .library-row-name').click();
        const drawer = page.getByTestId("triage-drawer");
        await drawer.getByTestId("drawer-notes").locator("textarea").fill("Written offline");
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        const settings = device.touch ? "nav-settings-mobile" : "nav-settings";
        await page.getByTestId(settings).click();
        if (device.touch) await page.getByTestId("settings-mobile-gist").click();
        const pending = page.getByTestId("gist-health-pending");
        await expect(pending).toHaveText("Changes waiting: 1");
        await expect(status).toHaveAttribute("data-phase", "offline_pending");
        const stored = await page.evaluate(() => localStorage.getItem("asterism:gist-sync-queue"));
        expect(stored).not.toContain("Written offline");
        expect(stored).not.toContain("acme/engine");

        // Back online, but GitHub is failing: the app is closed before anything got through.
        gists.refuse = () => 503;
        await context.setOffline(false);
        await page.clock.runFor(10_000);
        await page.reload();
        await page.getByTestId(settings).click();
        if (device.touch) await page.getByTestId("settings-mobile-gist").click();
        await expect(pending).toHaveText("Changes waiting: 1");
        const health = page.getByTestId("gist-health");
        await health.scrollIntoViewIfNeeded();
        expect(await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )).toBe(0);
        await health.screenshot({ path: testInfo.outputPath("health.png"), animations: "disabled" });

        gists.refuse = null;
        await expect(page.getByTestId("gist-auto-sync-switch")).not.toBeChecked();
        const hint = page.getByTestId("gist-auto-sync-switch");
        await expect(hint).toHaveAccessibleDescription(/Gist sync needs a fresh review/);
        await page.clock.runFor(10_000);
        const writes = () => gists.calls.filter(({ method }) => method === "PATCH" || method === "POST");
        expect(writes()).toHaveLength(0);
        expect(gists.payload.decisions[0].note).toBe("Start");

        await openDialog(page);
        await expect(sync(page, "preview")).toBeVisible();
        expect(writes()).toHaveLength(0);
        await sync(page, "confirm").click();
        await expect(sync(page, "done")).toBeVisible();
        expect(writes().map(({ method }) => method)).toEqual(["PATCH"]);
        await expect.poll(() => gists.payload.decisions[0].note).toBe("Written offline");
        await sync(page, "finish").click();
        await expect(pending).toHaveText("Nothing waiting to upload");
        await page.getByTestId("gist-health-history").click();
        await expect(sync(page, "history").locator('li[data-outcome="pushed"]')).not.toHaveCount(0);
        await expectFits(page, `catch-up history ${theme}`);
      });
    }

    test("creates a private gist here and merges it on a second device", async ({
      page,
      browser,
      context,
      baseURL,
    }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const gists = new FakeGists();
      await openSettings(page, gists, {
        decisions: kept("acme/engine", `Fast. ${TOKEN}`, ["cli"]),
        queue: [{ fullName: "acme/parser", goalNote: "Read the grammar" }],
      });
      await openDialog(page);
      await expect(sync(page, "content").locator('[data-section="notes"]')).toContainText("1");
      await expectFits(page, "start");
      expect(gists.calls.map((call) => call.method)).toEqual(["GET"]);

      await sync(page, "create").click();
      await expect(sync(page, "done")).toBeVisible();
      await expect(sync(page, "id")).toHaveText(GIST_ID);
      await expectFits(page, "created");
      expect(gists.calls.map((call) => [call.method, call.url])).toEqual([
        ["GET", "https://api.github.com/gists?per_page=100"],
        // Looked again right before creating.
        ["GET", "https://api.github.com/gists?per_page=100"],
        ["POST", "https://api.github.com/gists"],
      ]);
      const upload = gists.calls[2].body;
      expect(JSON.parse(upload).public).toBe(false);
      for (const secret of [TOKEN, LLM_KEY]) expect(upload).not.toContain(secret);
      expect(gists.payload.readingQueue).toMatchObject([{ repo: "acme/parser", goalNote: "Read the grammar" }]);
      await sync(page, "copy").click();
      await expect(sync(page, "linked")).toContainText("已複製 Gist ID。");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(GIST_ID);
      await sync(page, "finish").click();
      await expect(page.getByTestId("gist-studio-open")).toBeFocused();
      await expect(page.getByTestId("gist-studio-state")).toContainText(GIST_ID);

      gists.calls = [];
      await onSecondDevice(browser, { ...options, baseURL, locale: "zh-TW" }, async (other) => {
        await openSettings(other, gists, { decisions: kept("acme/parser", "Second device") });
        await openDialog(other);
        await enterId(other, "https://example.com/not-a-gist");
        await expect(sync(other, "bad-reference")).toBeVisible();
        expect(gists.calls.map((call) => call.method)).toEqual(["GET"]);

        gists.calls = [];
        await enterId(other, `https://gist.github.com/reader/${GIST_ID}`);
        await expect(sync(other, "preview")).toBeVisible();
        // Only here, only in the gist, changed, conflicts.
        expect(await cells(other, "notes")).toEqual(["1", "1", "0", "0"]);
        expect(await cells(other, "readingQueue")).toEqual(["0", "1", "0", "0"]);
        await sync(other, "differences").locator("summary").click();
        await expect(sync(other, "differences")).toContainText("acme/parser");
        await expectFits(other, "preview");
        expect(gists.calls.map((call) => call.method)).toEqual(["GET"]);

        await sync(other, "confirm").click();
        await expect(sync(other, "done")).toBeVisible();
        expect(gists.calls.map((call) => call.method)).toEqual(["GET", "GET", "PATCH"]);
        const queue = await other.evaluate(() => localStorage.getItem("asterism:reading-queue"));
        expect(queue).toContain("Read the grammar");
      });
      expect(gists.payload.decisions.map((row: { repo: string }) => row.repo)).toEqual([
        "acme/engine",
        "acme/parser",
      ]);

      // Back on the first device, the linked gist is compared at once.
      await openDialog(page);
      await expect(sync(page, "preview")).toBeVisible();
      expect(await cells(page, "notes")).toEqual(["0", "1", "0", "0"]);
      await sync(page, "confirm").click();
      await expect(sync(page, "done")).toBeVisible();
      await expectFits(page, "merged");
    });

    test("replaces unseen notes only after an explicit yes", async ({ page }) => {
      const gists = new FakeGists();
      gists.put({
        decisions: [{ repo: "acme/engine", status: "keep", decidedAt: T1, note: "From the other", tags: [] }],
      });
      const before = gists.content;
      await openSettings(page, gists, { decisions: kept("acme/engine", "From here"), gistId: GIST_ID });
      await openDialog(page);
      await expect(sync(page, "preview")).toBeVisible();
      expect(await cells(page, "notes")).toEqual(["0", "0", "0", "1"]);
      await expect(sync(page, "conflict-hint")).toBeVisible();
      await expect(sync(page, "at-risk")).toHaveCount(0);

      for (const mode of ["push", "pull"]) {
        await sync(page, `mode-${mode}`).click();
        await expect(sync(page, "at-risk")).toContainText("acme/engine");
        await expect(sync(page, "confirm")).toBeDisabled();
        await sync(page, "acknowledge").check();
        await expect(sync(page, "confirm")).toBeEnabled();
        await expectFits(page, mode);
      }
      // Another choice asks again.
      await sync(page, "mode-push").click();
      await expect(sync(page, "acknowledge")).not.toBeChecked();
      expect(gists.content).toBe(before);

      // The gist changes between the comparison and the yes.
      await sync(page, "acknowledge").check();
      gists.put({
        decisions: [{ repo: "acme/engine", status: "keep", decidedAt: T1, note: "Newer", tags: [] }],
      });
      await sync(page, "confirm").click();
      await expect(sync(page, "outdated")).toBeVisible();
      expect(gists.calls.every((call) => call.method === "GET")).toBe(true);

      await sync(page, "confirm").click();
      await expect(sync(page, "done")).toBeVisible();
      expect(gists.payload.decisions[0].note).toContain("Newer");
      expect(gists.payload.decisions[0].note).toContain("From here");
    });

    test("shows the preferences of the gist at once", async ({ page }) => {
      const gists = new FakeGists();
      gists.put({
        preferences: {
          "appearance.theme": "dark",
          "appearance.accent": "cobalt",
          "lists.density": "compact",
          "general.language": "en",
        },
      });
      await openSettings(page, gists, { gistId: GIST_ID });
      const html = page.locator("html");
      await expect(html).toHaveAttribute("data-theme", "light");
      await openDialog(page);
      await sync(page, "mode-pull").click();
      await sync(page, "confirm").click();
      await expect(sync(page, "done")).toBeVisible();
      await expect(html).toHaveAttribute("data-theme", "dark");
      await expect(html).toHaveAttribute("data-accent", "cobalt");
      await expect(html).toHaveAttribute("lang", "en");
      await expect(sync(page, "not-stored")).toHaveCount(0);
      await expect(sync(page, "finish")).toHaveText("Done");
      await expectFits(page, "pulled");
      expect(await page.evaluate(() => localStorage.getItem("asterism:list-density"))).toBe("compact");
      expect(gists.calls.every((call) => call.method === "GET")).toBe(true);
    });

    test("refuses a public gist, and explains a token that cannot write", async ({ page }) => {
      const gists = new FakeGists();
      gists.put({});
      gists.isPublic = true;
      await openSettings(page, gists, { decisions: kept("acme/engine", "Private") });
      await openDialog(page);
      await enterId(page, GIST_ID);
      await expect(sync(page, "problem")).toContainText("這個 Gist 是公開的");
      await expect(sync(page, "preview")).toHaveCount(0);
      await expectFits(page, "public");

      gists.refuse = (method) => (method === "POST" ? 404 : null);
      await sync(page, "create").click();
      await expect(sync(page, "problem")).toContainText("Token 沒有 Gist 權限");
      await expect(sync(page, "problem")).toContainText("GitHub 拒絕了這次同步（403）");
      await expect(sync(page, "dialog")).not.toContainText(TOKEN);
      expect(gists.calls.map((call) => call.method)).toEqual(["GET", "GET", "GET", "POST"]);

      await sync(page, "fix-token").click();
      await expect(sync(page, "dialog")).toHaveCount(0);
      await expect(page.locator("#settings-section-github")).toBeFocused();
    });

    test("guides a device without a token, and sends nothing", async ({ page }) => {
      const gists = new FakeGists();
      await openSettings(page, gists, { token: "" });
      await openDialog(page);
      await expect(sync(page, "state")).toHaveAttribute("data-view", "signIn");
      await expect(sync(page, "create")).toHaveCount(0);
      await expectFits(page, "no token");
      await sync(page, "open-github").click();
      await expect(page.locator("#settings-section-github")).toBeFocused();
      expect(gists.calls).toEqual([]);
    });

    test("unlinks this device and leaves the gist alone", async ({ page }) => {
      const gists = new FakeGists();
      gists.put({});
      await openSettings(page, gists, { gistId: GIST_ID });
      await openDialog(page);
      await expect(sync(page, "preview")).toBeVisible();
      await sync(page, "unlink").click();
      await expect(sync(page, "unlink-cancel")).toBeFocused();
      await expect(sync(page, "unlink-confirm")).toContainText("Gist 不會刪除");
      await expectFits(page, "unlink");
      await sync(page, "unlink-yes").click();
      await expect(sync(page, "unlinked")).toBeVisible();
      // Found again, but not linked again without a yes.
      await expect(sync(page, "preview-gist")).toBeVisible();
      await expect(page.getByTestId("gist-studio-state")).toHaveCount(0);
      expect(gists.calls.map((call) => call.method)).toEqual(["GET", "GET"]);
    });
  });
}

test("works from the keyboard alone", async ({ page }) => {
  const gists = new FakeGists();
  gists.put({ decisions: [{ repo: "acme/parser", status: "keep", decidedAt: T1, note: "Remote", tags: [] }] });
  await openSettings(page, gists, { decisions: kept("acme/engine", "Local") });
  await page.getByTestId("gist-studio-open").focus();
  await page.keyboard.press("Enter");
  const dialog = sync(page, "dialog");
  const inside = () => dialog.evaluate((el) => el.contains(document.activeElement));
  await sync(page, "advanced").locator("summary").focus();
  await page.keyboard.press("Enter");
  await sync(page, "reference").focus();
  await page.keyboard.insertText(GIST_ID);
  await page.keyboard.press("Enter");
  // The new step takes the focus, and Tab stays in the dialog.
  await expect(dialog.getByRole("heading", { level: 3, name: "差異預覽" })).toBeFocused();
  for (let i = 0; i < 10; i += 1) {
    await page.keyboard.press("Tab");
    expect(await inside()).toBe(true);
  }
  await dialog.getByRole("radio").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("radio").nth(1)).toBeChecked();
  await page.keyboard.press("ArrowUp");
  await sync(page, "confirm").focus();
  await page.keyboard.press("Enter");
  await expect(sync(page, "done").getByRole("heading").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("gist-studio-open")).toBeFocused();
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test(`the column names of the comparison stay apart beside a notch in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const gists = new FakeGists();
    gists.put({
      decisions: [{ repo: "acme/engine", status: "skip", decidedAt: T1, note: "Remote", tags: ["x"] }],
      collections: [{ id: "c1", name: "Tools", repos: ["acme/engine"], updatedAt: T1 }],
      preferences: { "appearance.accent": "rose" },
    });
    await openSettings(page, gists, { gistId: GIST_ID, decisions: kept("acme/engine", "Local"), locale });
    await openDialog(page);
    await expect(sync(page, "table")).toBeVisible();
    for (const width of [390, 412, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [left, right] of [[0, 0], [47, 47], [47, 0], [0, 47]]) {
        await page.evaluate((sides) => {
          for (const [side, size] of Object.entries(sides)) {
            document.documentElement.style.setProperty(`--safe-${side}`, `${size}px`);
          }
        }, { left, right, top: left || right ? 47 : 0, bottom: left || right ? 34 : 0 });
        const where = `${locale} ${width} ${left}/${right}`;
        await expectFits(page, where);
        const problems = await sync(page, "table").evaluate((table) => {
          const found: string[] = [];
          for (const row of table.querySelectorAll("tr")) {
            const words = [...row.children].flatMap((cell, column) => {
              const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
              const out: Array<{ word: string; column: number; box: DOMRect }> = [];
              while (walker.nextNode()) {
                const node = walker.currentNode as Text;
                for (const { 0: word, index } of node.data.matchAll(/\S+/g)) {
                  const range = document.createRange();
                  range.setStart(node, index);
                  range.setEnd(node, index + word.length);
                  const boxes = [...range.getClientRects()];
                  // Chinese, Japanese and Korean may wrap anywhere; a Latin word stays whole.
                  if (/^[\w-]+$/.test(word) && new Set(boxes.map(({ top }) => Math.round(top))).size > 1) found.push(`${word} is split`);
                  out.push(...boxes.map((box) => ({ word, column, box })));
                  const own = cell.getBoundingClientRect();
                  if (boxes.some((box) => box.left < own.left - 0.5 || box.right > own.right + 0.5)) found.push(`${word} leaves its column`);
                }
              }
              return out;
            });
            for (const a of words) for (const b of words) {
              if (a.column < b.column && a.box.right > b.box.left && b.box.right > a.box.left &&
                  a.box.bottom > b.box.top && b.box.bottom > a.box.top) found.push(`${a.word} overlaps ${b.word}`);
            }
          }
          return found;
        });
        expect(problems, where).toEqual([]);
      }
    }
  });

  for (const theme of ["light", "dark"] as const) {
    test.describe(`390px ${locale} ${theme}`, () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale });

      test("every step fits, reads well and has room for a finger", async ({ page }) => {
        const gists = new FakeGists();
        gists.put({
          decisions: [
            { repo: LONG, status: "keep", decidedAt: T1, note: "Remote", tags: ["x"] },
            { repo: "acme/engine", status: "skip", decidedAt: T1, note: "", tags: [] },
          ],
          collections: [{ id: "c1", name: "W".repeat(60), repos: ["acme/engine"], updatedAt: T1 }],
          preferences: { "appearance.accent": "rose" },
        });
        await openSettings(page, gists, { decisions: { ...kept(LONG, "Local") }, locale, theme });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, "Settings").toBe(0);
        await openDialog(page);
        const check = async (where: string) => {
          await expectFits(page, `${locale} ${theme} ${where}`);
          const small = await sync(page, "dialog")
            .locator("button, summary, a, label:has(input), input[type=text]")
            .evaluateAll((controls) =>
              controls
                .filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 40)
                .map((el) => `${el.textContent} ${el.getBoundingClientRect().height}`),
            );
          expect(small, where).toEqual([]);
        };
        await check("start");
        await enterId(page, "?");
        await expect(sync(page, "bad-reference")).toBeVisible();
        await check("bad reference");
        await enterId(page, GIST_ID);
        await expect(sync(page, "preview")).toBeVisible();
        await sync(page, "differences").locator("summary").click();
        await sync(page, "mode-push").click();
        await expect(sync(page, "at-risk")).toBeVisible();
        await check("preview");
        await sync(page, "acknowledge").check();
        await sync(page, "confirm").click();
        await expect(sync(page, "done")).toBeVisible();
        await check("done");
        await sync(page, "finish").click();
        await openDialog(page);
        await expect(sync(page, "identical")).toBeVisible();
        await sync(page, "unlink").click();
        await check("linked");
      });
    });
  }
}
