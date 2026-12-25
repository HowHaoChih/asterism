import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** Note templates in the drawer, on desktop and phone, in both themes and all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** The one project that the demo data keeps, so it has a note field. */
const KEPT = "x18n-dev/x18n";
const MINE = "Found this through a friend.\nKeep the <b>exact</b> wording — 保留原文。";

async function openDrawer(page: Page) {
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await page.locator(`.library-row[data-repo="${KEPT}"] .library-row-name`).click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toHaveAttribute("data-repo", KEPT);
  const notes = drawer.getByTestId("drawer-notes");
  await notes.scrollIntoViewIfNeeded();
  return { drawer, note: notes.locator("textarea"), open: notes.getByTestId("note-template-open") };
}

async function start(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  return openDrawer(page);
}

/** The state is written a moment after a change; a reload before that would drop it. */
async function expectStored(page: Page, note: string) {
  const stored = () =>
    page.evaluate(
      (wanted) =>
        new Promise<boolean>((resolve, reject) => {
          const open = indexedDB.open("asterism_v2", 1);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const names = [...db.objectStoreNames];
            const tx = db.transaction(names);
            const all = names.map((name) => tx.objectStore(name).getAll());
            tx.oncomplete = () => {
              db.close();
              const text = all.map(({ result }) => JSON.stringify(result)).join();
              // State that is kept as JSON text is escaped twice.
              const inner = JSON.stringify(wanted);
              resolve(text.includes(inner) || text.includes(JSON.stringify(inner).slice(1, -1)));
            };
          };
        }),
      note,
    );
  await expect.poll(stored).toBe(true);
}

/** Neither the page, the drawer nor the picker scrolls sideways, and nothing sticks out of the picker. */
async function expectFits(page: Page) {
  await settle(page);
  const wide = await page.evaluate(() => {
    const dialog = document.querySelector('[data-testid="note-template-dialog"]');
    const areas = [
      document.documentElement,
      document.querySelector('[data-testid="triage-drawer"]')!,
      ...(dialog ? [dialog, ...dialog.querySelectorAll(".overflow-y-auto")] : []),
    ];
    const frame = dialog?.getBoundingClientRect();
    return {
      scroll: Math.max(...areas.map((el) => el.scrollWidth - el.clientWidth)),
      outside: [...(dialog?.querySelectorAll("*") ?? [])]
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.left < frame!.left - 0.5 || box.right > frame!.right + 0.5);
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ scroll: 0, outside: [] });
}

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme, locale: "en" });

      test("a template is inserted, answered and kept from the keyboard", async ({ page }) => {
        const { drawer, note, open } = await start(page);
        await note.fill("");
        await open.focus();
        await page.keyboard.press("Enter");
        const dialog = page.getByTestId("note-template-dialog");
        await expect(dialog).toBeVisible();
        await expect(dialog.getByTestId("note-template-append")).toHaveCount(0);
        await expectFits(page);

        // Close button, then the group of templates, then the footer.
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await expect(dialog.getByTestId("note-template-starred-reason")).toBeFocused();
        await page.keyboard.press("ArrowDown");
        await expect(dialog.getByRole("radio", { name: "Trial plan" })).toBeChecked();
        await expect(dialog.getByTestId("note-template-preview")).toContainText("Time limit");
        await page.keyboard.press("Tab");
        await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(dialog.getByTestId("note-template-insert")).toBeFocused();
        await page.keyboard.press("Enter");

        await expect(dialog).toHaveCount(0);
        await expect(note).toBeFocused();
        await page.keyboard.type("see if it replaces our script");
        await expect(note).toHaveValue(
          /^## Trial plan\n\n- Goal: see if it replaces our script\n- Where I will try it: \n/,
        );
        await expectFits(page);
        const saved = await note.inputValue();

        // Closing the drawer saves, and the note survives a reload.
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        await expectStored(page, saved);
        await page.reload();
        await expect((await openDrawer(page)).note).toHaveValue(saved);
      });

      test("an existing note stays whole above, below and after Cancel", async ({ page }) => {
        const { drawer, note, open } = await start(page);
        const dialog = page.getByTestId("note-template-dialog");
        await note.fill(MINE);

        await open.click();
        await dialog.getByTestId("note-template-production-risk").check();
        await expectFits(page);
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(note).toHaveValue(MINE);
        await open.click();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(drawer).toBeVisible();
        await expect(open).toBeFocused();
        await expect(note).toHaveValue(MINE);

        await open.click();
        await dialog.getByTestId("note-template-security-license").check();
        await dialog.getByTestId("note-template-append").click();
        const appended = await note.inputValue();
        expect(appended.startsWith(`${MINE}\n\n---\n\n## Security and license review\n`)).toBe(true);
        // The caret is in sight, at the first answer.
        await page.keyboard.type("MIT");
        await expect(note).toHaveValue(/- License and obligations: MIT\n/);

        await open.click();
        await dialog.getByTestId("note-template-first-contribution").check();
        await dialog.getByTestId("note-template-insert").click();
        const both = await note.inputValue();
        expect(both.startsWith("## First contribution plan\n")).toBe(true);
        expect(both).toContain(`\n\n---\n\n${MINE}\n\n---\n\n## Security and license review\n`);

        // A template that is there already cannot be added again.
        await open.click();
        await dialog.getByTestId("note-template-security-license").check();
        await expect(dialog.getByTestId("note-template-status")).toContainText("already has this template");
        await expect(dialog.getByTestId("note-template-insert")).toBeDisabled();
        await expect(dialog.getByTestId("note-template-append")).toBeDisabled();
        await expectFits(page);
        await page.keyboard.press("Escape");
        await expect(note).toHaveValue(both);

        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        await expectStored(page, both);
        await page.reload();
        await expect((await openDrawer(page)).note).toHaveValue(both);
      });
    });
  }
}

/** The heading of the first template and of the trial plan. */
const TITLES = {
  "zh-TW": ["為什麼加星", "試用計畫"],
  "zh-CN": ["为什么加星", "试用计划"],
  en: ["Why I starred this", "Trial plan"],
  ja: ["スターを付けた理由", "お試し計画"],
  ko: ["스타를 준 이유", "시험 사용 계획"],
} as const;

for (const [locale, [first, trial]] of Object.entries(TITLES)) {
  test.describe(`390px ${locale}`, () => {
    test.use({
      viewport: { width: 390, height: 844 },
      locale,
      hasTouch: true,
      isMobile: true,
      reducedMotion: "reduce",
    });

    test("every template fits a phone, is easy to tap and speaks the language", async ({ page }) => {
      const { note, open } = await start(page);
      await note.fill(MINE);
      expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await open.tap();
      const dialog = page.getByTestId("note-template-dialog");
      await expect(dialog.getByRole("radio", { name: first })).toBeChecked();
      for (const option of await dialog.locator("label").all()) {
        expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await option.tap();
        await expectFits(page);
      }
      for (const button of await dialog.locator('[data-testid^="note-template-"]:is(button)').all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await dialog.getByRole("radio", { name: trial }).check();
      await dialog.getByTestId("note-template-append").tap();
      const value = await note.inputValue();
      expect(value.startsWith(`${MINE}\n\n---\n\n## ${trial}\n`)).toBe(true);
      await expectFits(page);
    });
  });
}
