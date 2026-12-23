import { expect, test, type Page } from "@playwright/test";

/**
 * Star Manager Pro: the 72px ledger and the journey through lists, structured search, row
 * menus, stages, release radar, similar tools and the import of another tool's stars.
 * Fully offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

/**
 * Offline guard: abort every non-local request; all but avatar images are recorded.
 * The dev server's local bridge is stubbed, because it could reach a real model with the
 * developer's own keys and would make the app depend on the machine it runs on.
 */
test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const { hostname, pathname } = new URL(url);
    if (LOCAL_HOSTS.includes(hostname)) {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      if (!pathname.startsWith("/api/local/")) return route.continue();
    } else if (route.request().method() === "GET" && AVATAR_URL.test(url)) {
      return route.abort();
    }
    blockedExternal.push(url);
    return route.abort();
  });
});

test.afterEach(() => {
  expect(blockedExternal, "external requests must stay at zero").toEqual([]);
  expect(pageErrors, "the page must not throw").toEqual([]);
});

async function openApp(page: Page, viewport = { width: 1440, height: 900 }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

const LIBRARY_ROW = 'li[data-testid^="library-"][data-repo]';

async function openLibrary(page: Page, viewport?: { width: number; height: number }) {
  await openApp(page, viewport);
  await page.getByTestId("nav-library").click();
  await expect(page.locator(LIBRARY_ROW).first()).toBeVisible();
}

const libraryRow = (page: Page, repo: string) => page.locator(`li[data-repo="${repo}"]`);

/** The number behind "N 個專案" in the list heading. */
async function visibleCount(page: Page): Promise<number> {
  return Number((await page.getByTestId("library-visible-count").innerText()).replace(/\D/g, ""));
}

/** Position and size of a row and of each of its columns. */
function rowGeometry(page: Page, index: number): Promise<number[]> {
  return page
    .locator(LIBRARY_ROW)
    .nth(index)
    .evaluate((row) =>
      [row, ...row.querySelectorAll(":scope > *, .library-row-aside > *")].flatMap((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      }),
    );
}

test.describe("Star Manager Pro", () => {
  for (const { width, height, minimum } of [
    { width: 1440, height: 900, minimum: 8 },
    { width: 1024, height: 768, minimum: 6 },
  ]) {
    test(`rows are 72px and at least ${minimum} fit at ${width}x${height}`, async ({ page }) => {
      await openLibrary(page, { width, height });
      const { heights, complete } = await page.evaluate((selector) => {
        const main = document.querySelector("main")!.getBoundingClientRect();
        const bottom = Math.min(main.bottom, window.innerHeight);
        const boxes = Array.from(document.querySelectorAll(selector), (row) =>
          row.getBoundingClientRect(),
        );
        return {
          heights: boxes.map((box) => box.height),
          complete: boxes.filter((box) => box.top >= main.top && box.bottom <= bottom + 0.5).length,
        };
      }, LIBRARY_ROW);
      for (const rowHeight of heights) expect(Math.abs(rowHeight - 72)).toBeLessThanOrEqual(0.5);
      expect(complete).toBeGreaterThanOrEqual(minimum);
    });

    test(`hovering a row moves nothing at ${width}x${height}`, async ({ page }) => {
      await openLibrary(page, { width, height });
      for (const index of [0, 2, 4]) {
        await page.mouse.move(0, 0);
        const actions = page.locator(LIBRARY_ROW).nth(index).locator(".library-row-actions");
        await expect(actions).toHaveCSS("opacity", "0");
        const before = await rowGeometry(page, index);

        await page.locator(LIBRARY_ROW).nth(index).hover();
        await expect(actions).toHaveCSS("opacity", "1");
        const after = await rowGeometry(page, index);

        expect(after).toHaveLength(before.length);
        const drift = Math.max(...after.map((value, i) => Math.abs(value - before[i])));
        expect(drift, `row ${index} drifted by ${drift}px`).toBeLessThanOrEqual(0.5);
      }
    });
  }

  test("a custom list is created and filled from a row", async ({ page }) => {
    await openLibrary(page);
    const repo = (await page.locator(LIBRARY_ROW).first().getAttribute("data-repo")) ?? "";

    await page.getByRole("button", { name: "新增清單" }).click();
    await page.getByRole("textbox", { name: "新增清單" }).fill("週末試玩");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "週末試玩" })).toBeVisible();
    await expect(page.locator(LIBRARY_ROW)).toHaveCount(0);

    await page.getByTestId("library-list-all").click();
    await libraryRow(page, repo).hover();
    await libraryRow(page, repo).getByRole("button", { name: `${repo} 的清單` }).click();
    await libraryRow(page, repo).getByRole("checkbox", { name: "週末試玩" }).check();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: /^週末試玩/ }).click();
    await expect(page.locator(LIBRARY_ROW)).toHaveCount(1);
    await expect(libraryRow(page, repo)).toBeVisible();
  });

  test("structured search filters the list and each filter can be removed", async ({ page }) => {
    await openLibrary(page);
    const total = await visibleCount(page);
    const search = page.getByRole("searchbox", { name: "搜尋星標庫" });

    await search.fill("lang:python");
    await expect.poll(() => visibleCount(page)).toBeLessThan(total);
    const python = await visibleCount(page);
    expect(python).toBeGreaterThan(0);
    const languages = await page.locator(`${LIBRARY_ROW} .library-row-language`).allInnerTexts();
    expect(new Set(languages.map((name) => name.trim()))).toEqual(new Set(["Python"]));

    const chip = page.getByRole("button", { name: "移除篩選 lang:python" });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(search).toHaveValue("");
    await expect.poll(() => visibleCount(page)).toBe(total);

    // "is:untagged" and its negation split the library without overlap.
    await search.fill("is:untagged");
    await expect(page.getByRole("button", { name: "移除篩選 is:untagged" })).toBeVisible();
    await expect.poll(() => visibleCount(page)).toBeLessThan(total);
    const untagged = await visibleCount(page);
    await search.fill("-is:untagged");
    await expect.poll(() => visibleCount(page)).toBe(total - untagged);
  });

  test("the row menu lists its actions and saves a starred repo", async ({ page }) => {
    await openLibrary(page);
    const starred = page.getByTestId("library-starred-item").first();
    const repo = (await starred.getAttribute("data-repo")) ?? "";
    const row = libraryRow(page, repo);

    await row.hover();
    const trigger = row.getByRole("button", { name: `${repo} 的更多動作` });
    await trigger.click();
    const menu = row.getByRole("group", { name: `${repo} 的更多動作` });
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(menu.getByRole("link", { name: `前往 GitHub 檢視 ${repo}` })).toHaveAttribute(
      "href",
      `https://github.com/${repo}`,
    );
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    await menu.getByRole("button", { name: "收錄到 Asterism" }).click();
    await expect(menu).toHaveCount(0);
    await expect(row).toHaveAttribute("data-testid", "library-saved-item");
  });

  test("changing the stage updates the row and the workflow lists", async ({ page }) => {
    await openLibrary(page);
    const repo = (await page.locator(LIBRARY_ROW).first().getAttribute("data-repo")) ?? "";
    const row = libraryRow(page, repo);
    await expect(row.getByTestId("library-row-stage")).toHaveCount(0);

    await row.hover();
    await row.getByRole("combobox", { name: `${repo} 的使用階段` }).selectOption("using");
    await expect(row.getByTestId("library-row-stage")).toHaveText("使用中");

    const toolbox = page.getByTestId("library-list-using-stack");
    await expect(toolbox.locator(".tabular")).toHaveText("1");
    await toolbox.click();
    await expect(page.locator(LIBRARY_ROW)).toHaveCount(1);
    await expect(row).toBeVisible();
  });

  test("release radar and similar tools open, and a group is compared side by side", async ({
    page,
  }) => {
    await openLibrary(page);

    // The scan itself needs GitHub, so the radar is only checked up to its button.
    await page.getByRole("tab", { name: /^版本雷達/ }).click();
    await expect(page.getByText("雷達上還沒有版本", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "立即掃描最新版本" })).toBeEnabled();

    await page.getByRole("tab", { name: /^相似工具/ }).click();
    const cluster = page.getByTestId("library-cluster").first();
    const members = await cluster.locator("li button").allInnerTexts();
    expect(members.length).toBeGreaterThanOrEqual(2);
    await cluster.getByRole("button", { name: "並排比較" }).click();

    const dialog = page.getByTestId("library-compare-dialog");
    await expect(dialog).toBeInViewport({ ratio: 1 });
    const columns = dialog.locator("thead th");
    expect(await columns.count()).toBeGreaterThanOrEqual(2);
    for (const key of ["stars", "freshness", "license", "topics", "curators"]) {
      await expect(dialog.getByTestId(`compare-${key}`).locator("td")).toHaveCount(
        await columns.count(),
      );
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("an Awesome list is previewed and imported", async ({ page }) => {
    await openLibrary(page);
    const total = await visibleCount(page);

    await page.getByRole("button", { name: "匯入星標" }).click();
    const dialog = page.getByTestId("library-import-dialog");
    const confirm = dialog.getByRole("button", { name: "確認匯入" });
    await expect(confirm).toBeDisabled();
    await dialog
      .getByRole("textbox")
      .fill(
        [
          "# Awesome Gates",
          "## 終端工具",
          "- [Alpha](https://github.com/gate-owner/alpha) - 第一個工具",
          "- [Beta](https://github.com/gate-owner/beta) - 第二個工具",
          "## 編輯器",
          "- [Gamma](https://github.com/gate-owner/gamma) - 第三個工具",
        ].join("\n"),
      );
    await expect(dialog.getByTestId("library-import-preview")).toContainText(
      "將新增 3 個專案、2 個清單",
    );
    // A preview writes nothing.
    expect(await visibleCount(page)).toBe(total);

    await confirm.click();
    await expect(dialog.getByRole("status")).toContainText("已新增 3 個專案");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await expect.poll(() => visibleCount(page)).toBe(total + 3);
    await page.getByRole("button", { name: /^終端工具/ }).click();
    await expect(page.locator(LIBRARY_ROW)).toHaveCount(2);
    await expect(libraryRow(page, "gate-owner/alpha")).toBeVisible();
    await expect(libraryRow(page, "gate-owner/beta")).toBeVisible();
  });

  test("J / K scroll the current row clear of the header and ignore a resting cursor", async ({
    page,
  }) => {
    await openLibrary(page, { width: 1024, height: 768 });
    const current = page.locator(`${LIBRARY_ROW}.row-selected`);
    await expect(current).toHaveCount(1);
    // Leave the cursor on a row in the middle of the list.
    await page.locator(LIBRARY_ROW).nth(3).hover();
    const geometry = await rowGeometry(page, 0);

    const checkCurrent = async () => {
      // Read at once: a wash or a scroll that still animates would show up here.
      const state = await page.evaluate((selector) => {
        const rows = Array.from(document.querySelectorAll<HTMLElement>(selector));
        const row = rows.find((el) => el.classList.contains("row-selected"))!;
        const box = row.getBoundingClientRect();
        const main = document.querySelector("main")!.getBoundingClientRect();
        const header = document.querySelector("header.page-chrome")!.getBoundingClientRect();
        const clear = "rgba(0, 0, 0, 0)";
        return {
          visible: box.top >= header.bottom && box.bottom <= main.bottom,
          lit: rows.filter((el) => getComputedStyle(el).backgroundColor !== clear).length,
          revealed: rows.filter(
            (el) => getComputedStyle(el.querySelector(".library-row-actions")!).opacity !== "0",
          ).length,
          animations: rows.flatMap((el) => el.getAnimations({ subtree: true })).length,
        };
      }, LIBRARY_ROW);
      expect(state).toEqual({ visible: true, lit: 1, revealed: 0, animations: 0 });
    };
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press("j");
      await checkCurrent();
    }
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press("k");
      await checkCurrent();
    }
    await expect(page.locator(LIBRARY_ROW).first()).toHaveClass(/row-selected/);

    // The accent bar is there, and it moves nothing inside the row.
    const bar = await current.evaluate((el) => {
      const { width, left, content } = getComputedStyle(el, "::before");
      return { width, left, content };
    });
    expect(bar).toEqual({ width: "2px", left: "0px", content: '""' });
    const after = await rowGeometry(page, 0);
    expect(after.map((v, i) => v - geometry[i]).filter((d, i) => i % 4 !== 1 && d !== 0)).toEqual([]);

    // A real movement brings the hover back.
    const row = page.locator(LIBRARY_ROW).nth(2);
    await row.hover();
    await expect(row.locator(".library-row-actions")).toHaveCSS("opacity", "1");
  });

  test("a repo is staged, listed, annotated and found without the mouse", async ({ page }) => {
    await openLibrary(page);
    const total = await visibleCount(page);
    await page.keyboard.press("j");
    const repo = (await page.locator(LIBRARY_ROW).nth(1).getAttribute("data-repo")) ?? "";
    const row = libraryRow(page, repo);
    await expect(row).toHaveClass(/row-selected/);

    await page.keyboard.press("3");
    await expect(row.getByTestId("library-row-stage")).toHaveText("使用中");

    // No list yet: L goes straight to the name of a new one.
    await page.keyboard.press("l");
    await expect(row.getByRole("group", { name: `${repo} 的清單` })).toBeInViewport({ ratio: 1 });
    await page.keyboard.type("週末 jkl");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /^週末 jkl/ })).toBeVisible();

    await page.keyboard.press("n");
    await page.keyboard.type("jot 1234");
    await page.keyboard.press("Enter");
    await expect(row.locator(".library-row-note")).toHaveText("jot 1234");

    await page.keyboard.press("v");
    await expect(row).toHaveAttribute("data-selected", "true");
    await page.keyboard.press("Escape");
    await expect(row).toHaveAttribute("data-selected", "false");

    await page.keyboard.press("/");
    const search = page.getByRole("searchbox", { name: "搜尋星標庫" });
    await expect(search).toBeFocused();
    await page.keyboard.type("status:using");
    await expect.poll(() => visibleCount(page)).toBe(1);
    await page.keyboard.press("Escape");
    await expect(search).not.toBeFocused();
    await expect.poll(() => visibleCount(page)).toBe(total);

    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("People: J / K move the marked row without moving a column", async ({ page }) => {
    await openApp(page, { width: 1024, height: 768 });
    await page.getByTestId("nav-people").click();
    const people = page.locator("tr[data-login]");
    await expect(people.first()).toHaveClass(/row-selected/);
    const columns = () =>
      page
        .locator("tr[data-login] > td")
        .evaluateAll((cells) => cells.map((cell) => [cell.getBoundingClientRect().x, cell.clientWidth]));
    const before = await columns();
    await page.keyboard.press("j");
    await expect(people.nth(1)).toHaveClass(/row-selected/);
    expect(await columns()).toEqual(before);
    const bar = await people
      .nth(1)
      .locator("td")
      .first()
      .evaluate((cell) => getComputedStyle(cell, "::before").width);
    expect(bar).toBe("2px");

    await page.keyboard.press("a");
    await expect(page.getByTestId("people-add-popover").getByRole("textbox").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("people-add-popover")).toHaveCount(0);
  });

  test("the shortcut sheet fits 1024x768 and scrolls in a 400px high window", async ({ page }) => {
    await openLibrary(page, { width: 1024, height: 768 });
    await page.keyboard.press("?");
    const dialog = page.getByRole("dialog", { name: "鍵盤快捷鍵" });
    const surface = dialog.locator(".dialog-surface");
    await expect(dialog.getByRole("region", { name: "我的清單" })).toBeVisible();
    await expect(surface).toBeInViewport({ ratio: 1 });
    const body = surface.locator(":scope > div").last();
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

    await page.setViewportSize({ width: 1024, height: 400 });
    await expect(surface).toBeInViewport({ ratio: 1 });
    const last = dialog.locator("kbd").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });
});
