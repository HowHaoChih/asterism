import { expect, test, type Page } from "@playwright/test";
import { NativeGithub } from "./support/nativeGithub";
import { settle } from "./support/settle";

/**
 * Quick Capture on a phone while the account changes under it, in the real Settings and with a
 * synthetic GitHub, and with a reading queue that the browser refuses to store.
 */
const A = "gho_synthetic_a";
const B = "gho_synthetic_b";
const SHARED = "https://github.com/acme/rocket\nshared-before-the-change";
const NOT_SAVED = {
  "zh-TW": "瀏覽器無法儲存，所以沒有加入研讀清單",
  "zh-CN": "浏览器无法保存，所以没有加入研读清单",
  en: "Not added: the browser could not save it",
  ja: "読書キューに追加していません",
  ko: "독서 큐에 추가하지 않았습니다",
};
let pageErrors: string[] = [];

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
});
test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

const form = (page: Page) => page.getByTestId("quick-capture");
const input = (page: Page) => page.getByTestId("quick-capture-input");

async function openCapture(page: Page): Promise<void> {
  await page.getByTestId("open-command-palette-mobile").tap();
  await page.getByTestId("command-palette").locator('[data-key="capture"]').tap();
  await expect(form(page)).toBeVisible();
}

test.describe("the account changes", () => {
  /** What the shell does when another app shares something. */
  const share = (page: Page, text: string) =>
    page.evaluate((text) => {
      const handlers = Reflect.get(window, "nativeListeners") as Record<string, Array<(event: unknown) => void>>;
      for (const handler of handlers["asterism://share-intent"]) {
        handler({ event: "asterism://share-intent", id: 1, payload: { text } });
      }
    }, text);

  const others = (page: Page) => page.getByTestId("quick-capture-other-draft");
  const tags = (page: Page) => page.getByTestId("quick-capture-shared-tags");
  const note = (page: Page) => page.getByTestId("quick-capture-shared-note");
  const BOAT = "https://github.com/acme/boat";

  /** Text, note and tags as typed by hand. */
  async function typeDraft(page: Page): Promise<void> {
    await openCapture(page);
    await input(page).fill("acme/typed");
    await tags(page).fill("orbit, engine");
    await note(page).fill("note of the typed one");
  }
  async function expectTyped(page: Page): Promise<void> {
    await expect(input(page)).toHaveValue("acme/typed");
    await expect(tags(page)).toHaveValue("orbit, engine");
    await expect(note(page)).toHaveValue("note of the typed one");
  }
  async function back(page: Page): Promise<void> {
    await page.goBack();
    await expect(form(page)).toHaveCount(0);
  }
  async function cancel(page: Page): Promise<void> {
    await page.getByTestId("quick-capture-close").tap();
    await expect(form(page)).toHaveCount(0);
  }

  async function openSettings(page: Page, locale = "zh-TW"): Promise<NativeGithub> {
    const github = new NativeGithub();
    github.accounts = { [A]: "mock-a", [B]: "mock-b" };
    github.nextToken = A;
    github.codePending = true;
    await github.install(page, {});
    await page.addInitScript(() => {
      const internals = Reflect.get(window, "__TAURI_INTERNALS__");
      const { invoke } = internals;
      const callbacks: Array<(event: unknown) => void> = [];
      // All of them, as in the shell. In development React subscribes twice, and one is not active.
      const listeners: Record<string, Array<(event: unknown) => void>> = {};
      internals.transformCallback = (callback: (event: unknown) => void) => callbacks.push(callback) - 1;
      internals.invoke = async (command: string, args: Record<string, unknown> = {}) => {
        if (command === "plugin:event|listen") {
          (listeners[String(args.event)] ??= []).push(callbacks[Number(args.handler)]);
        }
        return invoke(command, args);
      };
      Reflect.set(window, "nativeListeners", listeners);
    });
    // After the synthetic GitHub, which has a language of its own.
    await page.addInitScript((locale) => localStorage.setItem("asterism_ui_language", locale), locale);
    await page.goto("/");
    await expect(page.getByTestId("repo-row").first()).toBeVisible();
    await page.getByTestId("nav-settings-mobile").tap();
    await page.getByTestId("settings-mobile-github").tap();
    return github;
  }
  const login = (page: Page) => page.getByTestId("github-device-login");
  const signIn = (page: Page) => login(page).getByRole("button", { name: "使用 GitHub 登入" }).tap();
  const stored = (page: Page) => page.evaluate(() => sessionStorage.getItem("test:github-token"));

  /** The form is empty, stays empty over "back", and so does the draft. */
  async function expectForgotten(page: Page): Promise<void> {
    await expect(input(page)).toHaveValue("");
    await page.goBack();
    await expect(form(page)).toHaveCount(0);
    await openCapture(page);
    await expect(input(page)).toHaveValue("");
  }

  test("a text shared while the sign-in waits is gone once it succeeds, and again after signing out", async ({ page }) => {
    const github = await openSettings(page);
    await signIn(page);
    await expect(login(page).getByTestId("github-device-code")).toBeVisible();
    await share(page, SHARED);
    await expect(input(page)).toHaveValue(SHARED);
    github.codePending = false;
    await expect.poll(() => stored(page)).toBe(A);
    await expectForgotten(page);

    // The same with a kept draft, over signing out and over the next account.
    await input(page).fill(SHARED);
    await page.goBack();
    await login(page).getByRole("button", { name: "登出", exact: true }).tap();
    await expect.poll(() => stored(page)).toBe("");
    await openCapture(page);
    await expect(input(page)).toHaveValue("");
    await page.goBack();

    github.codePending = true;
    github.nextToken = B;
    await signIn(page);
    await expect(login(page).getByTestId("github-device-code")).toBeVisible();
    await openCapture(page);
    await input(page).fill(SHARED);
    await page.getByTestId("quick-capture-shared-note").fill("note of the last session");
    github.codePending = false;
    await expect.poll(() => stored(page)).toBe(B);
    await expectForgotten(page);
    await input(page).fill("acme/rocket");
    await expect(page.getByTestId("quick-capture-shared-note")).toHaveValue("");
    expect(github.unexpected).toEqual([]);
  });

  test("a sign-in that GitHub refuses leaves the shared text alone", async ({ page }) => {
    const github = await openSettings(page);
    github.refuseAccount = () => ({ status: 401, headers: {}, text: "{}" });
    await signIn(page);
    await expect(login(page).getByTestId("github-device-code")).toBeVisible();
    await share(page, SHARED);
    await expect(input(page)).toHaveValue(SHARED);
    github.codePending = false;
    await expect(login(page).getByTestId("github-device-code")).toHaveCount(0);
    expect(await stored(page)).toBe("");
    await page.goBack();
    await expect(form(page)).toHaveCount(0);
    await openCapture(page);
    await expect(input(page)).toHaveValue(SHARED);
  });

  for (const signedIn of [false, true]) {
    const account = `signed ${signedIn ? "in" : "out"}`;
    const prepare = async (page: Page): Promise<void> => {
      const github = await openSettings(page);
      if (!signedIn) return;
      github.codePending = false;
      await signIn(page);
      await expect.poll(() => stored(page)).toBe(A);
    };

    test(`a typed draft outlives a shared one, ${account}`, async ({ page }) => {
      await prepare(page);
      // The typed one is kept, then a shared one is edited, kept and cancelled.
      await typeDraft(page);
      await back(page);
      await share(page, BOAT);
      await expect(input(page)).toHaveValue(BOAT);
      await note(page).fill("note of the boat");
      await back(page);
      await openCapture(page);
      await expect(input(page)).toHaveValue(BOAT);
      await expect(note(page)).toHaveValue("note of the boat");
      await cancel(page);
      await openCapture(page);
      await expectTyped(page);
      await expect(others(page)).toHaveCount(0);

      // A share arrives in the middle of typing.
      await share(page, BOAT);
      await expect(input(page)).toHaveValue(BOAT);
      await expect(note(page)).toHaveValue("");
      await cancel(page);
      await openCapture(page);
      await expectTyped(page);
    });

    test(`shares in a row and a typed draft stay apart, ${account}`, async ({ page }) => {
      await prepare(page);
      await typeDraft(page);
      await share(page, "acme/one");
      await share(page, "acme/two");
      await expect(input(page)).toHaveValue("acme/two");
      await expect(others(page)).toHaveText(["acme/typed", "acme/one"]);
      await form(page).locator('input[type="radio"][value="queue"]').check();
      await page.getByTestId("quick-capture-add").tap();
      await expect(form(page)).toHaveCount(0);
      const queue = await page.evaluate(() => JSON.parse(localStorage.getItem("asterism:reading-queue")!));
      expect(queue.map((item: { fullName: string }) => item.fullName)).toEqual(["acme/two"]);
      await openCapture(page);
      await expect(input(page)).toHaveValue("acme/one");
      await others(page).tap();
      await expectTyped(page);
      await expect(others(page)).toHaveText(["acme/one"]);
    });
  }

  test("a cancelled sign-in keeps every draft, a successful one none", async ({ page }) => {
    const github = await openSettings(page);
    await typeDraft(page);
    await back(page);
    await signIn(page);
    await expect(login(page).getByTestId("github-device-code")).toBeVisible();
    await share(page, BOAT);
    await expect(input(page)).toHaveValue(BOAT);
    await back(page);
    await login(page).getByRole("button", { name: "取消登入" }).tap();
    await expect(login(page).getByRole("status")).toHaveText("已取消登入。");
    expect(await stored(page)).toBe("");
    await openCapture(page);
    await expect(input(page)).toHaveValue(BOAT);
    await others(page).tap();
    await expectTyped(page);
    await back(page);

    github.codePending = false;
    await signIn(page);
    await expect.poll(() => stored(page)).toBe(A);
    await openCapture(page);
    await expect(others(page)).toHaveCount(0);
    await expectForgotten(page);
    await expect(others(page)).toHaveCount(0);
  });

  for (const [locale, [group, go]] of Object.entries({
    "zh-TW": ["另有 4 份未送出的草稿", "續寫「acme/typed」"],
    "zh-CN": ["另有 4 份未提交的草稿", "继续编辑“acme/typed”"],
    en: ["Other unsent drafts: 4", "Continue “acme/typed”"],
    ja: ["ほかに未送信の下書きが 4 件あります", "「acme/typed」の続きを書く"],
    ko: ["보내지 않은 다른 초안 4개", "“acme/typed” 이어서 쓰기"],
  })) {
    test(`the other drafts can be reached above a keyboard, ${locale}`, async ({ page }) => {
      await page.addInitScript(() =>
        localStorage.setItem(
          "asterism:appearance-preferences",
          JSON.stringify({ accent: "ink", fontScale: "large", motion: "system" }),
        ),
      );
      await openSettings(page, locale);
      await typeDraft(page);
      await input(page).focus();
      await page.evaluate(() => {
        const root = document.documentElement;
        root.style.setProperty("--vv-height", "420px");
        root.style.setProperty("--vv-offset-top", "0px");
        root.dataset.keyboard = "open";
      });
      const long = `https://github.com/acme/${"long-name-".repeat(12)}`;
      for (const text of ["acme/one", long, "acme/three", BOAT]) await share(page, text);
      await expect(input(page)).toHaveValue(BOAT);
      const inside = () => form(page).evaluate((el) => el.contains(document.activeElement));
      await expect.poll(inside).toBe(true);

      const list = form(page).getByRole("group", { name: group, exact: true });
      await expect(list.getByRole("button")).toHaveCount(4);
      const label = await list.getAttribute("aria-labelledby");
      expect((await form(page).getAttribute("aria-describedby"))!.split(" ")).toContain(label);
      await settle(page);
      const box = (await form(page).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(420.5);
      for (const button of await list.getByRole("button").all()) {
        await button.scrollIntoViewIfNeeded();
        const at = (await button.boundingBox())!;
        expect(await button.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
        expect(at.x).toBeGreaterThanOrEqual(box.x);
        expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
        expect(
          await button.evaluate((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          }),
        ).toBe(true);
      }
      expect(await form(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      // The field is still reached by scrolling, clear of the button below it.
      await input(page).scrollIntoViewIfNeeded();
      await expect(input(page)).toBeInViewport({ ratio: 0.5 });

      await list.getByRole("button", { name: go, exact: true }).tap();
      await expectTyped(page);
      await expect.poll(inside).toBe(true);
      await expect(form(page)).toHaveCount(1);
    });
  }
});

for (const [locale, message] of Object.entries(NOT_SAVED)) {
  test(`a queue that cannot be stored keeps the form and can be tried again, ${locale}`, async ({ page }) => {
    await page.route("**/*", (route) => {
      const { hostname, protocol } = new URL(route.request().url());
      return hostname === "127.0.0.1" || !protocol.startsWith("http") ? route.continue() : route.abort();
    });
    await page.addInitScript((locale) => {
      localStorage.setItem("asterism_ui_language", locale);
      localStorage.setItem(
        "asterism:appearance-preferences",
        JSON.stringify({ accent: "ink", fontScale: "large", motion: "system" }),
      );
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === "asterism:reading-queue" && !Reflect.get(window, "queueMayBeStored")) {
          throw new DOMException("full", "QuotaExceededError");
        }
        setItem.call(this, key, value);
      };
    }, locale);
    await page.goto("/");
    await expect(page.getByTestId("repo-row").first()).toBeVisible();
    await openCapture(page);
    await input(page).fill(SHARED);
    await form(page).locator('input[type="radio"][value="queue"]').check();
    const row = page.locator('[data-testid="quick-capture-row"][data-repo="acme/rocket"]');
    await row.getByRole("button").tap();
    await row.getByRole("textbox").fill("read the scheduler");
    const add = page.getByTestId("quick-capture-add");
    await add.tap();

    const problem = form(page).getByRole("alert");
    await expect(problem).toContainText(message);
    // On screen above the button, without anything sticking out.
    await settle(page);
    const [text, button, box] = await Promise.all([problem, add, form(page)].map(async (el) => (await el.boundingBox())!));
    expect(text.y + text.height).toBeLessThanOrEqual(button.y);
    expect(text.x).toBeGreaterThanOrEqual(box.x);
    expect(text.x + text.width).toBeLessThanOrEqual(box.x + box.width);
    expect(button.y + button.height).toBeLessThanOrEqual(box.y + box.height);

    await page.goBack();
    await openCapture(page);
    await expect(input(page)).toHaveValue(SHARED);
    await expect(row).toHaveAttribute("data-state", "picked");
    await page.evaluate(() => Reflect.set(window, "queueMayBeStored", true));
    await add.tap();
    await expect(form(page)).toHaveCount(0);
    const queue = await page.evaluate(() => JSON.parse(localStorage.getItem("asterism:reading-queue")!));
    expect(queue).toMatchObject([{ fullName: "acme/rocket", goalNote: "read the scheduler" }]);
    expect(queue).toHaveLength(1);
  });
}
