import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/**
 * Quick Capture: paste a text or a list of links, check what was found, add it to the library, Explore
 * or the reading queue, and find it there after a reload. At 1440 and 390 px, in light and dark, in five languages,
 * with the keyboard alone, and without a request to the outside.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;
const LONG = "a-name-without-any-space-that-is-far-too-long-for-a-phone-screen-of-390-pixels";

const COPY = {
  "zh-TW": { browser: "zh-TW", title: "快速收錄", queue: "研讀清單", found: "找到 5 個專案", add: "加入清單（3）" },
  "zh-CN": { browser: "zh-CN", title: "快速收录", queue: "研读清单", found: "找到 5 个项目", add: "加入清单（3）" },
  en: { browser: "en-US", title: "Quick capture", queue: "Reading queue", found: "5 repositories found", add: "Add to library (3)" },
  ja: { browser: "ja-JP", title: "クイック追加", queue: "読書キュー", found: "5 件のリポジトリを検出", add: "リストに追加（3）" },
  ko: { browser: "ko-KR", title: "빠른 추가", queue: "독서 큐", found: "저장소 5개를 찾았습니다", add: "목록에 추가 (3)" },
} as const;

/** Two list entries, a repeated issue link, a name to check, a long name and two other links. */
const textWith = (known: string) =>
  [
    "- [Rocket](https://github.com/acme/rocket) - Fast planner <b>core</b> #database",
    "- https://github.com/ACME/Rocket/issues/12",
    "git@github.com:acme/boat.git",
    `https://github.com/acme/${LONG}`,
    "maybe acme/plane as well",
    `https://github.com/${known}`,
    `https://github.com/settings/tokens?description=${LONG}`,
    "https://gitlab.com/acme/other",
  ].join("\n");

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    if (LOCAL_HOSTS.includes(new URL(url).hostname)) return route.continue();
    if (!AVATAR_URL.test(url)) blockedExternal.push(url);
    return route.abort();
  });
});

test.afterEach(() => {
  expect(blockedExternal, "a pasted text must not cause a request").toEqual([]);
  expect(pageErrors, "the page must not throw").toEqual([]);
});

const dialog = (page: Page) => page.getByTestId("quick-capture");
const field = (page: Page) => page.getByTestId("quick-capture-input");
const addButton = (page: Page) => page.getByTestId("quick-capture-add");
const row = (page: Page, name: string) =>
  page.locator(`[data-testid="quick-capture-row"][data-repo="${name}"]`);

/** Opens the app and returns a repository that is in the demo library already. */
async function openApp(page: Page): Promise<string> {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  const first = page.locator("li.library-row[data-repo]").first();
  await expect(first).toBeVisible();
  return (await first.getAttribute("data-repo"))!;
}

/** The library as it is saved, as one text. The app saves it half a second after a change. */
async function savedLibrary(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const read = <T,>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await read(indexedDB.open("asterism_v2", 1));
    try {
      const store = db.transaction("state", "readonly").objectStore("state");
      return JSON.stringify(await read(store.getAll()));
    } finally {
      db.close();
    }
  });
}

async function openCapture(page: Page): Promise<void> {
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("quick capture");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
}

/** Pastes like a user does: through the clipboard event of the field. */
async function paste(page: Page, text: string): Promise<void> {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await field(page).focus();
  await page.keyboard.press("ControlOrMeta+v");
}

/** Neither the page nor any part of the dialog is wider than its frame, and the dialog is on screen. */
async function expectFits(page: Page, where: string): Promise<void> {
  await settle(page);
  const problems = await dialog(page).evaluate((dialog) => {
    const found: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) found.push(`page is ${root.scrollWidth} wide`);
    const box = dialog.getBoundingClientRect();
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) {
      found.push(`dialog at ${JSON.stringify(box)}`);
    }
    for (const el of [dialog, ...dialog.querySelectorAll("*")]) {
      const { overflowX } = getComputedStyle(el);
      if (["auto", "scroll"].includes(overflowX) && el.scrollWidth > el.clientWidth) {
        found.push(`scrolls sideways: ${el.outerHTML.slice(0, 120)}`);
      }
      const { left, right, width } = el.getBoundingClientRect();
      if (width > 0 && (left < box.left - 0.5 || right > box.right + 0.5)) {
        found.push(`sticks out: ${el.outerHTML.slice(0, 120)}`);
      }
    }
    return found;
  });
  expect(problems, where).toEqual([]);
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("pastes a text, checks the preview and adds it to the library", async ({ page }) => {
        const known = await openApp(page);
        await openCapture(page);
        await expect(addButton(page)).toBeDisabled();
        await expectFits(page, "empty");

        await paste(page, textWith(known));
        await expect(page.getByTestId("quick-capture-status")).toContainText(COPY["zh-TW"].found);
        await expect(row(page, "acme/rocket")).toHaveAttribute("data-state", "picked");
        await expect(row(page, "acme/rocket")).toContainText("Fast planner <b>core</b> #database");
        await expect(row(page, "acme/plane")).toHaveAttribute("data-state", "open");
        await expect(row(page, known)).toHaveAttribute("data-state", "there");
        await expect(row(page, known).getByRole("checkbox")).toBeDisabled();
        await page.getByTestId("quick-capture-skipped").locator("summary").click();
        await row(page, "acme/boat").getByRole("button").click();
        await expectFits(page, "preview with an open editor");

        await row(page, "acme/boat").getByRole("textbox").first().fill("值得一看");
        await row(page, `acme/${LONG}`).getByRole("checkbox").uncheck();
        await expect(addButton(page)).toHaveText("加入清單（2）");
        await addButton(page).click();
        await expect(dialog(page)).toBeHidden();
        await expect(page.getByTestId("toast-region")).toContainText("已收錄 2 個專案");

        await expect(page.locator('li.library-row[data-repo="acme/rocket"]')).toBeVisible();
        await expect.poll(() => savedLibrary(page)).toContain("值得一看");
        await page.reload();
        await page.getByTestId(width < 768 ? "nav-library-mobile" : "nav-library").click();
        await expect(page.locator('li.library-row[data-repo="acme/boat"]')).toContainText("值得一看");
        await openCapture(page);
        await field(page).fill("acme/rocket");
        await expect(row(page, "acme/rocket")).toHaveAttribute("data-state", "there");
        await expect(addButton(page)).toBeDisabled();
      });
    });
  }
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height } });

    test("queues a list of links in Explore from its own button, with one note for all", async ({ page }) => {
      await openApp(page);
      const opener = page.getByTestId(width < 768 ? "library-quick-capture" : "open-quick-capture");
      await opener.click();
      await expect(dialog(page)).toBeVisible();
      await field(page).fill("https://github.com/acme/one\nacme/two\ngit@github.com:acme/three.git");
      await page.getByRole("radio", { name: "探索" }).check();
      await page.getByTestId("quick-capture-shared-note").fill("聚會提到的");
      await page.getByTestId("quick-capture-shared-tags").fill("talk");
      await expectFits(page, "Explore");
      await page.getByTestId("quick-capture-shared-tags").press("Enter");
      await expect(dialog(page)).toBeHidden();
      await expect(opener).toBeFocused();
      await expect(page.getByTestId("toast-region")).toContainText("已將 3 個專案加入探索");
      await expect.poll(() => savedLibrary(page)).toContain("聚會提到的");

      await page.getByTestId(width < 768 ? "nav-explore-mobile" : "nav-explore").click();
      await page.getByRole("tab", { name: /趨勢前沿/ }).click();
      for (const name of ["acme/one", "acme/two", "acme/three"]) {
        await expect(page.locator(`[data-testid="repo-row"][data-repo="${name}"]`)).toBeVisible();
      }
    });
  });
}

test.describe("languages", () => {
  for (const [locale, copy] of Object.entries(COPY)) {
    test.describe(locale, () => {
      test.use({ locale: copy.browser, viewport: { width: 390, height: 844 } });

      test("speaks the language and fits a phone", async ({ page }) => {
        const known = await openApp(page);
        await openCapture(page);
        await expect(page.getByRole("dialog", { name: copy.title })).toHaveAttribute("lang", locale);
        await expectFits(page, `${locale} empty`);
        await field(page).fill(textWith(known));
        await expect(page.getByTestId("quick-capture-status")).toContainText(copy.found);
        await expect(addButton(page)).toHaveText(copy.add);
        await page.getByTestId("quick-capture-skipped").locator("summary").click();
        await row(page, "acme/rocket").getByRole("button").click();
        await expectFits(page, `${locale} library`);
        await page.getByRole("radio", { name: copy.queue }).check();
        await expect(row(page, known)).toHaveAttribute("data-state", "picked");
        await expectFits(page, `${locale} queue`);
      });
    });
  }
});

test("adds to the reading queue with the keyboard alone, and keeps it after a reload", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);
  const opener = page.getByTestId("open-command-palette");
  await opener.focus();
  await openCapture(page);
  await page.keyboard.type("acme/rocket - read its scheduler");

  // Tab stays inside the dialog, and reaches the destination and the button.
  const seen = new Set<string>();
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    const inside = await dialog(page).evaluate((dialog) => dialog.contains(document.activeElement));
    expect(inside).toBe(true);
    seen.add(await page.evaluate(() => document.activeElement!.outerHTML));
    if (await page.getByRole("radio", { name: "我的清單" }).evaluate((el) => el === document.activeElement)) {
      // Past Explore to the reading queue.
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      break;
    }
  }
  await expect(page.getByRole("radio", { name: "研讀清單" })).toBeChecked();
  await expect(addButton(page)).toHaveText("加入研讀清單（1）");
  await page.keyboard.press("Control+Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(page.getByTestId("toast-region")).toContainText("已將 1 個專案加入研讀清單");

  await page.reload();
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  const queue = await page.evaluate(() => localStorage.getItem("asterism:reading-queue"));
  expect(JSON.parse(queue!)).toMatchObject([{ fullName: "acme/rocket", goalNote: "read its scheduler" }]);
});

test("stays usable with a very long text", async ({ page }) => {
  await openApp(page);
  await openCapture(page);
  await paste(page, Array.from({ length: 5_000 }, (_, i) => `- https://github.com/acme/r${i} - note ${i}`).join("\n"));
  await expect(page.getByTestId("quick-capture-status")).toContainText("找到 500 個專案");
  await expect(page.getByTestId("quick-capture-notices")).toContainText("4,500");
  await expect(page.getByTestId("quick-capture-row")).toHaveCount(80);
  await field(page).press("End");
  await expectFits(page, "a full list");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
});
