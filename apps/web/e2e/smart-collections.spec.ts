import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/**
 * Smart Collections on the demo library: build one from rules while its preview updates, open it,
 * edit it, find it again after a reload, open it from a repository's list menu, delete it, and
 * check that everything fits and stays reachable at 1440 and 390 px, in light and dark, in the
 * five languages. Fully offline.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;
const STORAGE_KEY = "asterism:smart-collections";
const ROW = 'li.library-row[data-repo]';
/** The demo library: 19 starred repositories and one kept project. */
const LIBRARY_SIZE = 20;

const COPY = {
  "zh-TW": {
    browserLocale: "zh-TW",
    title: "智慧清單",
    createTitle: "新增智慧清單",
    editTitle: "編輯智慧清單",
    editLabel: "編輯規則",
    deleteLabel: "刪除智慧清單",
    createButton: "建立",
    saveButton: "儲存",
    topicsAny: "主題（任一）",
    match: (count: number, total: number) => `${total} 個專案中有 ${count} 個符合`,
  },
  "zh-CN": {
    browserLocale: "zh-CN",
    title: "智能清单",
    createTitle: "新建智能清单",
    editTitle: "编辑智能清单",
    editLabel: "编辑规则",
    deleteLabel: "删除智能清单",
    createButton: "创建",
    saveButton: "保存",
    topicsAny: "主题（任一）",
    match: (count: number, total: number) => `${total} 个项目中有 ${count} 个符合`,
  },
  en: {
    browserLocale: "en-US",
    title: "Smart collections",
    createTitle: "New smart collection",
    editTitle: "Edit smart collection",
    editLabel: "Edit rules",
    deleteLabel: "Delete smart collection",
    createButton: "Create",
    saveButton: "Save",
    topicsAny: "Topics (any)",
    match: (count: number, total: number) => `${count} of ${total} repositories match`,
  },
  ja: {
    browserLocale: "ja-JP",
    title: "スマートコレクション",
    createTitle: "スマートコレクションを作成",
    editTitle: "スマートコレクションを編集",
    editLabel: "ルールを編集",
    deleteLabel: "スマートコレクションを削除",
    createButton: "作成",
    saveButton: "保存",
    topicsAny: "トピック（いずれか）",
    match: (count: number, total: number) => `${total} 件中 ${count} 件が一致`,
  },
  ko: {
    browserLocale: "ko-KR",
    title: "스마트 컬렉션",
    createTitle: "새 스마트 컬렉션",
    editTitle: "스마트 컬렉션 편집",
    editLabel: "규칙 편집",
    deleteLabel: "스마트 컬렉션 삭제",
    createButton: "만들기",
    saveButton: "저장",
    topicsAny: "토픽(하나 이상)",
    match: (count: number, total: number) => `저장소 ${total}개 중 ${count}개 일치`,
  },
} as const;

type Copy = (typeof COPY)[keyof typeof COPY];

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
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

async function openLibrary(page: Page, theme: "light" | "dark" = "light"): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await expect(page.locator(ROW).first()).toBeVisible();
}

const rows = (page: Page) =>
  page.locator(ROW).evaluateAll((items) => items.map((item) => item.getAttribute("data-repo") ?? ""));
const sortedRows = async (page: Page) => (await rows(page)).sort();
const dialogOf = (page: Page) => page.getByTestId("smart-collection-dialog");
const statusOf = (page: Page) => page.getByTestId("smart-collection-status");
const previewOf = (page: Page) => page.getByTestId("smart-collection-preview");
const smartRail = (page: Page) => page.getByTestId("library-smart-collections");

/** On a phone the rail is in the filter sheet; choosing or creating a list closes it again. */
async function openRail(page: Page): Promise<void> {
  if (page.viewportSize()!.width < 640) await page.getByTestId("library-filter-button").click();
}

async function closeRail(page: Page): Promise<void> {
  if (page.viewportSize()!.width >= 640) return;
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("library-filter-sheet")).toHaveCount(0);
}
const storedCollections = (page: Page) =>
  page.evaluate((key) => {
    const stored = JSON.parse(localStorage.getItem(key) ?? "null") as
      | { version?: number; collections?: Array<{ id: string; name: string; rules: unknown }> }
      | null;
    return stored?.collections ?? [];
  }, STORAGE_KEY);

/** Neither the page, the main pane nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page, where: string, inDialog = false): Promise<void> {
  await settle(page);
  const wide = await page.evaluate((dialogOnly) => {
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    const dialog = document.querySelector<HTMLElement>('[data-testid="smart-collection-dialog"]');
    const box = dialog?.getBoundingClientRect();
    const host = dialogOnly ? dialog : null;
    return {
      page: root.scrollWidth - root.clientWidth,
      main: main.scrollWidth - main.clientWidth,
      dialogPane: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
      dialogOutside: box
        ? Math.max(-box.left, box.right - window.innerWidth, -box.top, box.bottom - window.innerHeight)
        : 0,
      blocks: host
        ? [...host.querySelectorAll("*")]
            .filter((child) => {
              const { left, right } = child.getBoundingClientRect();
              if (left === 0 && right === 0) return false;
              return left < -0.5 || right > root.clientWidth + 0.5;
            })
            .map((child) => child.outerHTML.slice(0, 120))
        : [],
    };
  }, inDialog);
  const ok = (value: number) => (value <= 0.5 ? 0 : value);
  expect(
    {
      page: ok(wide.page),
      main: ok(wide.main),
      dialogPane: ok(wide.dialogPane),
      dialogOutside: ok(wide.dialogOutside),
      blocks: wide.blocks,
    },
    where,
  ).toEqual({ page: 0, main: 0, dialogPane: 0, dialogOutside: 0, blocks: [] });
}

/** The dialog's own accessibility contract: named, modal, labelled controls, unique ids. */
async function auditDialog(page: Page): Promise<string[]> {
  return dialogOf(page).evaluate((dialog) => {
    const problems: string[] = [];
    if (dialog.getAttribute("role") !== "dialog") problems.push("missing role=dialog");
    if (dialog.getAttribute("aria-modal") !== "true") problems.push("dialog is not modal");
    const name = dialog.getAttribute("aria-label") ?? "";
    if (!name.trim()) problems.push("dialog has no accessible name");
    const ids = [...dialog.querySelectorAll<HTMLElement>("[id]")].map((el) => el.id);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (duplicates.length > 0) problems.push(`duplicate ids: ${duplicates.join(", ")}`);
    const nameOf = (el: Element): string => {
      const aria = el.getAttribute("aria-label")?.trim();
      if (aria) return aria;
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const text = labelledBy
          .split(/\s+/)
          .map((id) => dialog.querySelector(`#${CSS.escape(id)}`)?.textContent ?? "")
          .join(" ")
          .trim();
        if (text) return text;
      }
      const id = el.getAttribute("id");
      if (id) {
        const label = dialog.querySelector(`label[for="${CSS.escape(id)}"]`);
        const text = label?.textContent?.trim();
        if (text) return text;
      }
      const wrapped = el.closest("label");
      const wrappedText = wrapped?.textContent?.trim();
      if (wrappedText) return wrappedText;
      const title = el.getAttribute("title")?.trim();
      if (title) return title;
      return (el.textContent ?? "").trim();
    };
    for (const el of dialog.querySelectorAll<HTMLElement>(
      'button, input:not([type="hidden"]), select, textarea, a[href], summary, [tabindex]:not([tabindex="-1"])',
    )) {
      if (el.hidden || el.closest("[hidden]") || el.getAttribute("type") === "hidden") continue;
      if (!nameOf(el)) problems.push(`unnamed ${el.tagName.toLowerCase()} (${el.outerHTML.slice(0, 80)})`);
      if (el.tabIndex > 0) problems.push(`positive tabindex on ${el.outerHTML.slice(0, 80)}`);
    }
    for (const el of dialog.querySelectorAll<HTMLElement>("[aria-describedby]")) {
      for (const id of el.getAttribute("aria-describedby")!.split(/\s+/)) {
        if (!dialog.querySelector(`#${CSS.escape(id)}`)) problems.push(`aria-describedby points at missing ${id}`);
      }
    }
    return problems;
  });
}

async function createAgentCollection(page: Page, copy: Copy, minStars?: string): Promise<void> {
  await openRail(page);
  await page.getByTestId("library-smart-collection-new").click();
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("dialog", { name: copy.createTitle })).toBeVisible();
  await dialog.getByTestId("smart-collection-name").fill("AI agents");
  await dialog.getByTestId("smart-collection-topicsAny").fill("ai-agents");
  if (minStars) {
    await dialog.getByTestId("smart-collection-minStars").fill(minStars);
    await expect(statusOf(page)).toHaveText(copy.match(1, LIBRARY_SIZE));
  } else {
    await expect(statusOf(page)).toHaveText(copy.match(2, LIBRARY_SIZE));
  }
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`${width}px, ${theme}`, () => {
      test.use({ viewport: { width, height } });

      test("builds, previews, saves, reloads, reopens from a row and deletes", async ({ page }) => {
        const copy = COPY["zh-TW"];
        await openLibrary(page, theme);
        expect(await rows(page)).toHaveLength(LIBRARY_SIZE);
        await expectFits(page, "library at rest");

        // Create: the preview follows the rules as they are typed.
        await createAgentCollection(page, copy, "200000");
        const dialog = dialogOf(page);
        await expectFits(page, "new collection dialog", true);
        expect(await auditDialog(page)).toEqual([]);
        await expect(previewOf(page).getByText("NousResearch/hermes-agent")).toBeVisible();
        await expect(previewOf(page).getByText("Leonxlnx/taste-skill")).toHaveCount(0);
        await expect(previewOf(page).getByTestId("smart-collection-reasons")).toContainText(copy.topicsAny);

        await dialog.getByTestId("smart-collection-save").click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 2, name: "AI agents" })).toBeVisible();
        expect(await sortedRows(page)).toEqual(["NousResearch/hermes-agent"]);
        await expect(page.getByTestId("smart-collection-summary")).toContainText(
          `${copy.topicsAny}：ai-agents`,
        );
        await openRail(page);
        await expect(smartRail(page).locator("h2")).toHaveText(copy.title);
        const stored = await storedCollections(page);
        expect(stored).toHaveLength(1);
        expect(stored[0]).toMatchObject({
          name: "AI agents",
          rules: { topicsAny: ["ai-agents"], minStars: 200000 },
        });
        const id = stored[0].id;
        const railItem = page.getByTestId(`library-list-${id}`);
        await expect(railItem).toContainText("1");
        await expect(railItem).toHaveAttribute("aria-pressed", "true");
        await closeRail(page);
        await expectFits(page, "open smart collection");

        // Edit: another rule set and another name, checked in the preview first.
        await page.getByTestId("smart-collection-edit").click();
        await expect(dialog).toBeVisible();
        await expect(page.getByRole("dialog", { name: copy.editTitle })).toBeVisible();
        await expect(dialog.getByTestId("smart-collection-name")).toHaveValue("AI agents");
        await expect(dialog.getByTestId("smart-collection-topicsAny")).toHaveValue("ai-agents");
        await expect(dialog.getByTestId("smart-collection-minStars")).toHaveValue("200000");
        await expectFits(page, "edit collection dialog", true);
        expect(await auditDialog(page)).toEqual([]);
        await dialog.getByTestId("smart-collection-name").fill("Big TypeScript");
        await dialog.getByTestId("smart-collection-topicsAny").fill("");
        await dialog.getByTestId("smart-collection-languagesIn").fill("TypeScript");
        await dialog.getByTestId("smart-collection-minStars").fill("30000");
        await expect(statusOf(page)).toHaveText(copy.match(2, LIBRARY_SIZE));
        await expect(previewOf(page).getByText("KeygraphHQ/shannon")).toBeVisible();
        await expect(previewOf(page).getByText("Stirling-Tools/Stirling-PDF")).toBeVisible();
        await expect(previewOf(page).getByText("google-labs-code/stitch-skills")).toHaveCount(0);
        await dialog.getByTestId("smart-collection-save").click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 2, name: "Big TypeScript" })).toBeVisible();
        expect(await sortedRows(page)).toEqual([
          "KeygraphHQ/shannon",
          "Stirling-Tools/Stirling-PDF",
        ]);
        await expect(page.getByTestId("smart-collection-summary")).toContainText("TypeScript");
        await openRail(page);
        await expect(page.getByTestId(`library-list-${id}`)).toContainText("Big TypeScript");
        await closeRail(page);
        expect((await storedCollections(page))[0]).toMatchObject({
          id,
          name: "Big TypeScript",
          rules: { languagesIn: ["TypeScript"], minStars: 30000 },
        });

        // Reload: the collection is still stored and opens with its matches.
        await page.reload();
        const phone = width < 768;
        await expect(page.getByTestId(phone ? "nav-library-mobile" : "nav-library")).toBeVisible();
        await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
        await expect(page.locator(ROW).first()).toBeVisible();
        await openRail(page);
        await expect(page.getByTestId(`library-list-${id}`)).toContainText("2");
        await page.getByTestId(`library-list-${id}`).click();
        await expect(page.getByRole("heading", { level: 2, name: "Big TypeScript" })).toBeVisible();
        expect(await sortedRows(page)).toEqual([
          "KeygraphHQ/shannon",
          "Stirling-Tools/Stirling-PDF",
        ]);

        // Open from a row's list menu: the matched row names the collection it is in. The list
        // button of a row is hidden on phones, where the rail is the way in.
        if (width >= 768) {
          await page.getByTestId("library-list-all").click();
          await expect(page.locator(ROW)).toHaveCount(LIBRARY_SIZE);
          const row = page.locator('li.library-row[data-repo="KeygraphHQ/shannon"]');
          const otherRow = page.locator('li.library-row[data-repo="NousResearch/hermes-agent"]');
          await row.locator("button.library-lists-button").click();
          await expect(row.getByRole("group", { name: copy.title })).toBeVisible();
          await otherRow.locator("button.library-lists-button").click();
          await expect(otherRow.getByRole("group", { name: copy.title })).toHaveCount(0);
          await row.locator("button.library-lists-button").click();
          await row.getByRole("button", { name: "Big TypeScript", exact: true }).click();
          await expect(row.getByRole("button", { name: "Big TypeScript", exact: true })).toHaveCount(0);
          await expect(page.getByRole("heading", { level: 2, name: "Big TypeScript" })).toBeVisible();
          expect(await sortedRows(page)).toEqual([
            "KeygraphHQ/shannon",
            "Stirling-Tools/Stirling-PDF",
          ]);
          await expectFits(page, "reopened smart collection");
        }

        // Delete asks once, then the library is whole again and storage is empty.
        await page.getByTestId("smart-collection-delete").click();
        const confirm = page.getByRole("alertdialog", { name: copy.deleteLabel });
        await expect(confirm).toBeVisible();
        await confirm.getByRole("button", { name: copy.deleteLabel }).click();
        await openRail(page);
        await expect(page.getByTestId("library-smart-collection-new")).toBeVisible();
        await expect(page.getByTestId(`library-list-${id}`)).toHaveCount(0);
        await closeRail(page);
        await expect(page.locator(ROW)).toHaveCount(LIBRARY_SIZE);
        expect(await storedCollections(page)).toEqual([]);
        await expectFits(page, "after delete");
      });
    });
  }
}

test.describe("keyboard", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("opens the builder from the keyboard, keeps focus inside, closes on Escape and saves with Enter", async ({
    page,
  }) => {
    const copy = COPY["zh-TW"];
    await openLibrary(page, "light");
    const opener = page.getByTestId("library-smart-collection-new");
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = dialogOf(page);
    await expect(dialog).toBeFocused();
    expect(await auditDialog(page)).toEqual([]);

    // Tab stays inside the modal.
    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press("Tab");
      const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
      expect(inside, `Tab step ${i}`).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("smart-collection-name").fill("Keyboard picks");
    await dialog.getByTestId("smart-collection-topicsAny").fill("ai-agents");
    await expect(statusOf(page)).toHaveText(copy.match(2, LIBRARY_SIZE));
    // Enter in a field submits the form.
    await dialog.getByTestId("smart-collection-topicsAny").press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2, name: "Keyboard picks" })).toBeVisible();
    expect(await sortedRows(page)).toEqual(["Leonxlnx/taste-skill", "NousResearch/hermes-agent"]);
  });
});

test.describe("reduced motion", () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });

  test("the builder does not animate", async ({ page }) => {
    await openLibrary(page, "light");
    await page.getByTestId("library-smart-collection-new").click();
    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    const motion = await dialog.evaluate((panel) => {
      const backdrop = panel.parentElement!;
      return {
        panel: getComputedStyle(panel).animationName,
        backdrop: getComputedStyle(backdrop).animationName,
        running: document
          .getAnimations()
          .filter((animation) => animation.playState === "running")
          .map((animation) => (animation.effect as KeyframeEffect | null)?.target ?? null)
          .filter((target): target is Element => target !== null)
          .filter((target) => target === panel || target === backdrop || panel.contains(target))
          .map((target) => target.className || target.tagName),
      };
    });
    expect(motion.panel).toBe("none");
    expect(motion.backdrop).toBe("none");
    expect(motion.running).toEqual([]);
  });
});

test.describe("dark theme and five locales", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const locale of ["zh-TW", "zh-CN", "en-US", "ja-JP", "ko-KR"] as const) {
    const key = (
      {
        "zh-TW": "zh-TW",
        "zh-CN": "zh-CN",
        "en-US": "en",
        "ja-JP": "ja",
        "ko-KR": "ko",
      } as const
    )[locale];
    const copy: Copy = COPY[key];

    test.describe(locale, () => {
      test.use({ locale });

      test("the whole builder speaks the reader's language and fits the phone", async ({ page }) => {
        await openLibrary(page, "dark");
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
        await createAgentCollection(page, copy);
        const dialog = dialogOf(page);
        await expectFits(page, `${locale} new collection dialog`, true);
        expect(await auditDialog(page)).toEqual([]);
        await expect(dialog.getByTestId("smart-collection-save")).toHaveText(copy.createButton);
        await dialog.getByTestId("smart-collection-save").click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 2, name: "AI agents" })).toBeVisible();
        expect(await sortedRows(page)).toEqual(["Leonxlnx/taste-skill", "NousResearch/hermes-agent"]);
        await openRail(page);
        await expect(smartRail(page).locator("h2")).toHaveText(copy.title);
        await expect(smartRail(page).getByRole("button", { name: /AI agents/ })).toBeVisible();
        await closeRail(page);
        await expect(page.getByTestId("smart-collection-summary")).toContainText(copy.topicsAny);
        await expect(page.getByTestId("smart-collection-edit")).toHaveAttribute("aria-label", copy.editLabel);
        await expect(page.getByTestId("smart-collection-delete")).toHaveAttribute(
          "aria-label",
          copy.deleteLabel,
        );
        await expectFits(page, `${locale} open smart collection`);

        // Editing carries the localized save label and still fits.
        await page.getByTestId("smart-collection-edit").click();
        await expect(page.getByRole("dialog", { name: copy.editTitle })).toBeVisible();
        await expect(dialog.getByTestId("smart-collection-save")).toHaveText(copy.saveButton);
        await expectFits(page, `${locale} edit collection dialog`, true);
        expect(await auditDialog(page)).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);

        // Reload keeps the collection on the phone.
        await page.reload();
        await expect(page.getByTestId("nav-library-mobile")).toBeVisible();
        await page.getByTestId("nav-library-mobile").click();
        await expect(page.locator(ROW).first()).toBeVisible();
        const stored = await storedCollections(page);
        expect(stored).toHaveLength(1);
        await openRail(page);
        await expect(page.getByTestId(`library-list-${stored[0].id}`)).toContainText("2");
        await page.getByTestId(`library-list-${stored[0].id}`).click();
        expect(await sortedRows(page)).toEqual(["Leonxlnx/taste-skill", "NousResearch/hermes-agent"]);
      });
    });
  }
});
