import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Curation workflows: the weekly digest, saved library views, the public Awesome List and
 * profile snippet, the toast next to an open drawer, and the shared tab strip.
 * Fully offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

/** An emoji shortcode such as ":books:" that was not turned into anything readable. */
const SHORTCODE = /(?<![A-Za-z0-9_:/.]):[a-z][a-z0-9_+-]*:(?!:)/;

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

const LIBRARY_ROW = 'li[data-testid^="library-"][data-repo]';

async function openApp(page: Page, viewport = { width: 1440, height: 900 }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

async function openLibrary(page: Page): Promise<void> {
  await openApp(page);
  await page.getByTestId("nav-library").click();
  await expect(page.locator(LIBRARY_ROW).first()).toBeVisible();
}

/** The number behind "N 個專案" in the list heading. */
async function visibleCount(page: Page): Promise<number> {
  return Number((await page.getByTestId("library-visible-count").innerText()).replace(/\D/g, ""));
}

/** Keeps what the page copies, so the real clipboard is neither needed nor touched. */
async function recordClipboard(page: Page): Promise<() => Promise<string>> {
  await page.addInitScript(() => {
    const store = window as unknown as { __copied: string };
    store.__copied = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          store.__copied = text;
        },
      },
    });
  });
  return () => page.evaluate(() => (window as unknown as { __copied: string }).__copied);
}

async function openDigest(page: Page): Promise<Locator> {
  await page.getByTestId("open-weekly-digest").click();
  const digest = page.getByTestId("weekly-digest");
  await expect(digest).toBeVisible();
  return digest;
}

test.describe("Weekly Digest", () => {
  test("half a year later the demo brief is still full, clean and copyable", async ({ page }) => {
    // Loads the app twice, and may be the first to wait for a cold dev server.
    test.slow();
    const copied = await recordClipboard(page);
    // Only the date is pinned; timers keep running.
    const today = new Date();
    await page.clock.setFixedTime(today);
    await openApp(page);
    const fresh = await (await openDigest(page)).locator("article").innerText();

    await page.clock.setFixedTime(new Date(today.getTime() + 183 * 86_400_000));
    await page.reload();
    await expect(page.getByTestId("repo-row").first()).toBeVisible();
    const digest = await openDigest(page);

    const gems = digest.locator("section", {
      has: page.getByRole("heading", { name: "潛力寶藏" }),
    });
    expect(await gems.getByRole("listitem").count()).toBeGreaterThanOrEqual(3);
    expect(await digest.locator("section").count()).toBeGreaterThanOrEqual(3);
    const stats = (await digest.locator("dl dd").allInnerTexts()).map((n) =>
      Number(n.replace(/\D/g, "")),
    );
    expect(stats).toHaveLength(3);
    const [signals, curators] = stats;
    expect(signals).toBeGreaterThan(0);
    expect(curators).toBeGreaterThan(0);

    const text = await digest.locator("article").innerText();
    expect(text, "the demo week must not age").toBe(fresh);
    // Stored as ":books: List of awesome …", so the check below has something to catch.
    expect(text).toContain("List of awesome university courses");
    expect(text).not.toMatch(SHORTCODE);

    await digest.getByRole("button", { name: "複製 Markdown" }).click();
    await expect(digest.getByRole("button", { name: "已複製" })).toBeVisible();
    await expect(digest.getByRole("status").filter({ hasText: "已複製" })).toHaveCount(1);
    const markdown = await copied();
    expect(markdown).toMatch(/^# \S/);
    expect(markdown).toContain("https://github.com/");
    expect(markdown).toContain((await digest.getByTestId("digest-summary").innerText()).trim());
    // Obsidian, Notion and plain-text editors would show a shortcode as it is.
    expect(markdown).toContain("List of awesome university courses");
    expect(markdown).not.toContain(":books:");
    expect(markdown).not.toMatch(SHORTCODE);
  });

  for (const way of ["Escape", "the close button"] as const) {
    test(`after ${way}, J and Enter open the selected repo, not the digest again`, async ({
      page,
    }) => {
      await openApp(page);
      const digest = await openDigest(page);
      if (way === "Escape") await page.keyboard.press("Escape");
      else await digest.getByRole("button", { name: "關閉", exact: true }).click();
      await expect(digest).toHaveCount(0);

      await page.keyboard.press("j");
      const selected = page.locator('[data-testid="repo-row"][data-selected="true"]');
      await expect(selected).toHaveAttribute("aria-posinset", "2");
      const repo = (await selected.getAttribute("data-repo")) ?? "";
      expect(repo).not.toBe("");

      await page.keyboard.press("Enter");
      await expect(page.getByTestId("triage-drawer")).toHaveAttribute("data-repo", repo);
      await expect(digest).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(1);
    });
  }
});

test.describe("Saved Smart Views", () => {
  test("a search is saved, counted live, reopened, deleted and brought back", async ({ page }) => {
    await openLibrary(page);
    const total = await visibleCount(page);
    const search = page.getByRole("searchbox", { name: "搜尋星標庫" });
    const rail = page.getByTestId("library-saved-views");

    await search.fill("is:untagged");
    await expect.poll(() => visibleCount(page)).toBeLessThan(total);
    const untagged = await visibleCount(page);
    expect(untagged).toBeGreaterThan(0);

    await page.getByTestId("library-save-view").click();
    await page.getByRole("textbox", { name: "檢視名稱" }).fill("待補標籤");
    await page.getByRole("button", { name: "儲存", exact: true }).click();
    await expect(page.getByTestId("library-view-status")).toHaveText("已儲存檢視「待補標籤」");
    // A saved query cannot be saved twice.
    await expect(page.getByTestId("library-save-view")).toHaveCount(0);

    const view = rail.getByRole("button", { name: /^待補標籤/ });
    const count = view.locator(".library-rail-view-count");
    await expect(view).toHaveAttribute("aria-pressed", "true");
    await expect(count).toHaveText(String(untagged));

    await page.getByRole("button", { name: "清除搜尋" }).click();
    await expect.poll(() => visibleCount(page)).toBe(total);
    await expect(view).toHaveAttribute("aria-pressed", "false");

    await view.click();
    await expect(search).toHaveValue("is:untagged");
    await expect.poll(() => visibleCount(page)).toBe(untagged);

    // Tagging one of its repositories takes it out of the view, and out of the count.
    const row = page.locator(LIBRARY_ROW).first();
    await row.hover();
    await row.getByRole("button", { name: "加筆記" }).click();
    const tags = row.getByPlaceholder(/^自訂標籤/);
    await tags.fill("e2e-tag");
    await tags.press("Enter");
    await expect(count).toHaveText(String(untagged - 1));
    await expect.poll(() => visibleCount(page)).toBe(untagged - 1);

    await rail.getByRole("button", { name: "刪除檢視「待補標籤」" }).click();
    await expect(view).toHaveCount(0);
    const removed = rail.getByRole("status");
    await expect(removed).toContainText("已刪除「待補標籤」");
    await removed.getByRole("button").click();
    await expect(removed).toHaveCount(0);
    await expect(view).toBeFocused();
    await expect(count).toHaveText(String(untagged - 1));
  });

  test("a suggested view is added with the count it promised", async ({ page }) => {
    await openLibrary(page);
    const rail = page.getByTestId("library-saved-views");
    await page.getByTestId("library-view-suggestions").click();
    const suggestion = rail.getByRole("button", { name: /，加入為檢視$/ }).first();
    const name = ((await suggestion.getAttribute("aria-label")) ?? "").replace(/ \d+，加入為檢視$/, "");
    const promised = Number(await suggestion.locator(".tabular").innerText());
    expect(promised).toBeGreaterThan(0);
    await suggestion.click();

    const view = rail.locator('[data-testid^="library-view-"][aria-pressed]');
    await expect(view).toHaveCount(1);
    await expect(view).toContainText(name);
    await expect(view.locator(".library-rail-view-count")).toHaveText(String(promised));
    await view.click();
    await expect(view).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => visibleCount(page)).toBe(promised);
  });
});

/** The parts of an Awesome List that have to agree with each other. */
function outline(markdown: string) {
  const headings = Array.from(markdown.matchAll(/^## (.+)$/gm), (match) => match[1]);
  return {
    contents: headings[0],
    sections: headings.slice(1),
    toc: Array.from(markdown.matchAll(/^- \[(.+)\]\(#(.+)\)$/gm), (match) => ({
      label: match[1],
      anchor: match[2],
    })),
  };
}

test.describe("Awesome List and profile README", () => {
  test("both exports group the library and never contain a private note", async ({ page }) => {
    const copied = await recordClipboard(page);
    await openLibrary(page);

    // A note with a credential in it, on a repository that is part of both exports.
    const repo = (await page.locator(LIBRARY_ROW).first().getAttribute("data-repo")) ?? "";
    const token = `ghp_${"a1B2".repeat(9)}`;
    const row = page.locator(`li[data-repo="${repo}"]`);
    await page.keyboard.press("n");
    await page.keyboard.type(`PRIVATE-NOTE ${token}`);
    await page.keyboard.press("Enter");
    await expect(row.locator(".library-row-note")).toContainText("PRIVATE-NOTE");
    await page.keyboard.press("3");
    await expect(row.getByTestId("library-row-stage")).toHaveText("使用中");

    const expectPublic = (markdown: string) => {
      expect(markdown).not.toContain("PRIVATE-NOTE");
      expect(markdown).not.toContain(token);
      expect(markdown).not.toMatch(/gh[pousr]_[A-Za-z0-9]{16,}/);
    };

    await expect(page.getByRole("button", { name: "匯出" })).toHaveCount(1);
    await page.getByTestId("library-export").click();
    await page.getByRole("button", { name: "Awesome List 產生器（Markdown）" }).click();
    const dialog = page.getByTestId("library-awesome-dialog");
    await expect(dialog).toBeInViewport({ ratio: 1 });
    const preview = dialog.getByTestId("library-awesome-preview");
    const groupBy = dialog.getByRole("combobox", { name: "分組" });
    const read = async () => (await preview.textContent()) ?? "";

    const lists: string[] = [];
    for (const [group, section] of [
      ["language", "Python"],
      ["stage", "使用中"],
    ]) {
      await groupBy.selectOption(group);
      await expect(preview).toContainText(`## ${section}`);
      const markdown = await read();
      const { contents, sections, toc } = outline(markdown);
      expect(contents).toBe("目錄");
      expect(sections).toContain(section);
      // One link per section, in the same order, each to an anchor of its own.
      expect(toc.map((link) => link.label)).toEqual(sections);
      expect(new Set(toc.map((link) => link.anchor)).size).toBe(sections.length);
      expect(toc.find((link) => link.label === section)?.anchor).toBe(section.toLowerCase());
      expect(markdown).toContain(`(https://github.com/${repo})`);
      expectPublic(markdown);
      lists.push(markdown);
    }
    expect(lists[0]).not.toBe(lists[1]);

    await dialog.getByRole("button", { name: "複製 Markdown" }).click();
    await expect(dialog.getByRole("status")).toHaveText("已複製");
    expect(await copied()).toBe(lists[1]);
    await dialog.getByRole("button", { name: "關閉" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("library-export")).toBeFocused();

    // Narrowed to the annotated repository, so the snippet cannot miss it.
    await page.getByRole("searchbox", { name: "搜尋星標庫" }).fill("status:using");
    await expect.poll(() => visibleCount(page)).toBe(1);
    await page.getByTestId("library-export").click();
    await page.getByRole("button", { name: "複製 GitHub Profile README 片段" }).click();
    await expect(page.getByRole("status").filter({ hasText: "已複製" })).toBeVisible();
    const snippet = await copied();
    expect(snippet.startsWith("<!-- ASTERISM:START -->\n\n### 精選工具箱\n")).toBe(true);
    expect(snippet.trimEnd().endsWith("<!-- ASTERISM:END -->")).toBe(true);
    expect(snippet).toContain(`(https://github.com/${repo})`);
    expectPublic(snippet);
  });
});

test.describe("Toast beside the drawer", () => {
  for (const viewport of [
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
  ]) {
    test(`covers no footer button at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await openApp(page, viewport);
      await page.keyboard.press("Enter");
      const drawer = page.getByTestId("triage-drawer");
      await expect(drawer).toBeVisible();
      const repo = (await drawer.getAttribute("data-repo")) ?? "";

      await page.keyboard.press("s");
      const pill = page.locator(".toast-pill");
      await expect(pill).toContainText(`已收錄 ${repo}`);
      await expect(drawer).not.toHaveAttribute("data-repo", repo);
      // Measure where things come to rest, not a frame of the entrance.
      for (const moving of [pill, drawer]) {
        await moving.evaluate((el) =>
          Promise.allSettled(el.getAnimations().map((animation) => animation.finished)),
        );
      }
      await expect(pill).toBeInViewport({ ratio: 1 });

      const { buttons, covered } = await page.evaluate(() => {
        const toast = document.querySelector(".toast-pill")!.getBoundingClientRect();
        const visible = Array.from(
          document.querySelectorAll('[data-testid="drawer-footer"] button'),
          (el) => ({
            name: el.getAttribute("aria-label") ?? el.textContent,
            box: el.getBoundingClientRect(),
          }),
        ).filter(({ box }) => box.width > 0 && box.height > 0);
        return {
          buttons: visible.length,
          covered: visible
            .filter(
              ({ box }) =>
                Math.min(box.right, toast.right) > Math.max(box.left, toast.left) &&
                Math.min(box.bottom, toast.bottom) > Math.max(box.top, toast.top),
            )
            .map(({ name }) => name),
        };
      });
      // Previous, next, remark, skip, its reasons, and keep.
      expect(buttons).toBe(6);
      expect(covered, "footer buttons under the toast").toEqual([]);
    });
  }
});

test.describe("Shared tab strip", () => {
  for (const [view, tabs] of [
    ["explore", ["consensus", "gems", "for_you", "trending"]],
    ["library", ["saved", "releases", "clusters", "skipped"]],
    ["people", ["following", "discover", "taste"]],
  ] as const) {
    test(`${view}: Left and Right switch the tab and move the only Tab stop`, async ({ page }) => {
      await openApp(page);
      await page.getByTestId(`nav-${view}`).click();
      const strip = page.locator("main").getByRole("tablist").first();
      await expect(strip.getByRole("tab")).toHaveCount(tabs.length);

      const expectActive = async (id: string) => {
        const active = strip.locator(`#${view}-tab-${id}`);
        await expect(active).toBeFocused();
        await expect(active).toHaveAttribute("aria-selected", "true");
        await expect(strip.locator('[role="tab"][aria-selected="true"]')).toHaveCount(1);
        await expect(active).toHaveAttribute("tabindex", "0");
        await expect(strip.locator('[role="tab"][tabindex="-1"]')).toHaveCount(tabs.length - 1);
        await expect(page.locator(`#${view}-panel-${id}`)).toHaveAttribute(
          "aria-labelledby",
          `${view}-tab-${id}`,
        );
      };

      await strip.locator('[role="tab"][tabindex="0"]').focus();
      await expectActive(tabs[0]);
      // Once around to the right, then back to the left, wrapping at both ends.
      for (const id of [...tabs.slice(1), tabs[0]]) {
        await page.keyboard.press("ArrowRight");
        await expectActive(id);
      }
      for (const id of [...tabs].reverse()) {
        await page.keyboard.press("ArrowLeft");
        await expectActive(id);
      }
    });
  }
});
