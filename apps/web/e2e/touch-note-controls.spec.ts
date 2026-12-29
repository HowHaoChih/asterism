import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import { settle } from "./support/settle";

// Route-based network controls must see requests before an offline cache can serve them.
test.use({ serviceWorkers: "block" });

/** Adding a tag, folding the triage note and the Gist page, with a finger and with the keys. */
const WORDS = {
  "zh-TW": { add: "新增標籤", fold: "收合", page: "跨裝置同步", gist: "Gist 同步" },
  "zh-CN": { add: "添加标签", fold: "收起", page: "跨设备同步", gist: "Gist 同步" },
  en: { add: "Add tag", fold: "Collapse", page: "Cross-device sync", gist: "Gist sync" },
  ja: { add: "タグを追加", fold: "閉じる", page: "デバイス間同期", gist: "Gist 同期" },
  ko: { add: "태그 추가", fold: "접기", page: "기기 간 동기화", gist: "Gist 동기화" },
} as const;
const NOTE = "Folded by touch";
/** Longer than the limits that quick capture and the imports have for themselves. */
const LONG_TAGS = ["x".repeat(49), "😀".repeat(25), "工具".repeat(30)];

/** Text that an input method shows but has not committed. */
const compose = (session: CDPSession, text: string) =>
  session.send("Input.imeSetComposition", {
    text,
    selectionStart: text.length,
    selectionEnd: text.length,
  });

async function openApp(page: Page, locale: string) {
  await page.route("**/*", (route) => {
    const { hostname, pathname, protocol } = new URL(route.request().url());
    if (["data:", "blob:"].includes(protocol)) return route.continue();
    if (hostname !== "127.0.0.1") return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return route.continue();
  });
  await page.addInitScript((value) => localStorage.setItem("asterism_ui_language", value), locale);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

/** At least 44px each way, nothing on top of it, and nothing wider than the screen. */
async function expectTarget(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await settle(page);
  const { width, height, misses, overflow } = await control.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    return {
      width: box.width,
      height: box.height,
      misses: [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]].filter(
        ([dx, dy]) => !el.contains(document.elementFromPoint(x + dx, y + dy)),
      ),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(width).toBeGreaterThanOrEqual(44);
  expect(height).toBeGreaterThanOrEqual(44);
  expect(misses).toEqual([]);
  expect(overflow).toBeLessThanOrEqual(1);
}

/** The whole tag can be read, and the cross that removes it is inside, on the screen. */
async function expectWholeChip(chip: Locator) {
  await chip.scrollIntoViewIfNeeded();
  const { cross, clipped, inside } = await chip.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const icon = el.querySelector("svg")!.getBoundingClientRect();
    return {
      cross: icon.width,
      clipped: Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight),
      inside: icon.left >= box.left && icon.right <= box.right && box.right <= document.documentElement.clientWidth,
    };
  });
  expect(cross).toBeGreaterThanOrEqual(10);
  expect(clipped).toBeLessThanOrEqual(1);
  expect(inside).toBe(true);
}

const noteButton = (page: Page) =>
  page.getByTestId("zen-card").locator('button[aria-keyshortcuts="N"]');

/** Keeps the first repo with a note, by touch, and opens it from the Library. */
async function keepWithNote(page: Page, fold: string) {
  await page.getByTestId("open-zen-triage").tap();
  const card = page.getByTestId("zen-card");
  const repo = (await card.getAttribute("data-repo"))!;
  await noteButton(page).tap();
  const field = card.locator("textarea");
  await expect(field).toBeFocused();
  await field.fill(NOTE);
  const folder = card.getByRole("button", { name: fold, exact: true });
  await expectTarget(page, folder);
  await folder.tap();
  await expect(field).toHaveCount(0);
  await expect(noteButton(page)).toContainText(NOTE);
  await expect(card).toHaveAttribute("data-repo", repo);
  await expect(page.getByTestId("zen-handled")).toContainText("0");
  await expectTarget(page, noteButton(page));

  // Opened again the text is there; folded again the decision takes it along.
  await noteButton(page).tap();
  await expect(field).toHaveValue(NOTE);
  await expect(field).toBeFocused();
  await folder.tap();
  const zen = page.getByTestId("zen-triage");
  await zen.locator('button[aria-keyshortcuts="S"]').tap();
  await expect(page.getByTestId("zen-handled")).toContainText("1");
  await expect(card).not.toHaveAttribute("data-repo", repo);
  await zen.locator('button[aria-keyshortcuts="Escape"]').tap();
  await expect(zen).toHaveCount(0);

  await page.getByTestId("nav-library-mobile").tap();
  await page.locator("li[data-repo]", { hasText: NOTE }).locator(".library-row-name").tap();
  const notes = page.getByTestId("drawer-notes");
  await expect(notes.locator("textarea")).toHaveValue(NOTE);
  return notes;
}

for (const width of [390, 412]) {
  test.describe(`${width}px with touch`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });

    for (const [locale, words] of Object.entries(WORDS)) {
      test(`note, tags and the Gist page in ${locale}`, async ({ page }) => {
        await openApp(page, locale);
        const notes = await keepWithNote(page, words.fold);

        const field = notes.locator('input[aria-keyshortcuts="T"]');
        const add = notes.getByRole("button", { name: words.add, exact: true });
        await expectTarget(page, add);
        const tag = notes.getByRole("button", { name: /by-touch/ });
        await field.fill("by-touch");
        await add.tap();
        await expect(tag).toHaveCount(1);
        await expect(field).toHaveValue("");
        await expect(field).toBeFocused();
        await field.fill("by-touch");
        await add.tap();
        await expect(notes.getByRole("status")).toBeVisible();
        await expect(field).toHaveValue("by-touch");
        await expectTarget(page, add);
        await expect(tag).toHaveCount(1);
        for (const long of LONG_TAGS) {
          await field.fill(long);
          await add.tap();
          const chip = notes.getByRole("button", { name: long });
          await expect(chip).toHaveCount(1);
          await expect(field).toHaveValue("");
          await expectWholeChip(chip);
        }
        await expectTarget(page, add);
        const last = notes.getByRole("button", { name: LONG_TAGS[2] });
        await last.locator("svg").tap();
        await expect(last).toHaveCount(0);

        await page.goto("/");
        await page.getByTestId("nav-settings-mobile").tap();
        await page.getByTestId("settings-mobile-gist").tap();
        const section = page.locator('.settings-anchor[data-section="gist"]');
        await expect(section).toBeVisible();
        await expect(page.getByText(words.page, { exact: true }).filter({ visible: true })).toHaveCount(1);
        await expect(page.getByRole("heading", { level: 1, name: words.page })).toBeVisible();
        await expect(section.getByRole("heading")).toHaveCount(1);
        await expect(section.getByRole("heading", { level: 2, name: words.gist })).toBeVisible();
        await section.getByTestId("gist-studio-open").tap();
        await expect(page.getByRole("dialog", { name: words.gist })).toBeVisible();
      });
    }
  });
}

test.describe("an input method", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("never sends a word that is still being composed", async ({ page, context }) => {
    await openApp(page, "zh-TW");
    const notes = await keepWithNote(page, WORDS["zh-TW"].fold);
    const field = notes.locator('input[aria-keyshortcuts="T"]');
    const tags = notes.getByRole("button", { name: /^移除標籤/ });
    const before = await tags.count();
    const session = await context.newCDPSession(page);

    await field.tap();
    await compose(session, "ㄍㄨㄥ");
    // The Enter that takes a candidate.
    await field.evaluate((el) =>
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })),
    );
    // A keyboard that leaves the focus, and so the composition, in the field.
    await notes
      .getByRole("button", { name: "新增標籤", exact: true })
      .evaluate((el: HTMLElement) => el.click());
    await expect(field).toHaveValue("ㄍㄨㄥ");
    await expect(tags).toHaveCount(before);

    await session.send("Input.insertText", { text: "工具" });
    await expect(field).toHaveValue("工具");
    await notes.getByRole("button", { name: "新增標籤", exact: true }).tap();
    await expect(notes.getByRole("button", { name: "移除標籤 工具" })).toBeVisible();
    await expect(tags).toHaveCount(before + 1);
  });

  test("a real tap that ends the composition sends nothing, the next one sends once", async ({ page, context }) => {
    await openApp(page, "zh-TW");
    const notes = await keepWithNote(page, WORDS["zh-TW"].fold);
    const field = notes.locator('input[aria-keyshortcuts="T"]');
    const add = notes.getByRole("button", { name: "新增標籤", exact: true });
    const tags = notes.getByRole("button", { name: /^移除標籤/ });
    const before = await tags.count();
    const session = await context.newCDPSession(page);
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      for (const type of ["pointerdown", "pointercancel", "compositionend", "click"]) {
        document.addEventListener(type, () => seen.push(type), true);
      }
    });
    const events = () =>
      page.evaluate(() => (window as unknown as { seen: string[] }).seen.splice(0));
    const center = async () => {
      await add.scrollIntoViewIfNeeded();
      await settle(page);
      const box = (await add.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const expectKept = async (text: string) => {
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(text);
      await expect(tags).toHaveCount(before);
    };

    await field.tap();
    const { x, y } = await center();
    await events();
    await compose(session, "ㄍㄨㄥ");
    await page.touchscreen.tap(x, y);
    await expect(notes.getByRole("status")).toBeVisible();
    // The order that used to save the raw text.
    expect(await events()).toEqual(["pointerdown", "compositionend", "click"]);
    await expectKept("ㄍㄨㄥ");

    // A double tap is one action.
    await field.fill("");
    await compose(session, "ㄐㄩˋ");
    await Promise.all([page.touchscreen.tap(x, y), page.touchscreen.tap(x, y)]);
    await expect.poll(async () => (await events()).filter((type) => type === "click").length).toBe(2);
    await expectKept("ㄐㄩˋ");

    // A finger that starts on the button and is taken over by a scroll.
    await field.fill("");
    await compose(session, "ㄍㄨㄥ");
    await events();
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await expect.poll(events).toContain("pointercancel");
    await expectKept("ㄍㄨㄥ");

    // The candidate is taken: one tap, one tag, and nothing left for another.
    await session.send("Input.insertText", { text: "工具" });
    await expect(field).toHaveValue("工具");
    await add.tap();
    await expect(notes.getByRole("button", { name: "移除標籤 工具" })).toHaveCount(1);
    await expect(field).toHaveValue("");
    await add.tap();
    await expect(tags).toHaveCount(before + 1);
  });

  test("a press let go outside the button does not stop the keyboard", async ({ page, context }) => {
    await openApp(page, "en");
    const notes = await keepWithNote(page, WORDS.en.fold);
    const field = notes.locator('input[aria-keyshortcuts="T"]');
    const add = notes.getByRole("button", { name: "Add tag", exact: true });
    const session = await context.newCDPSession(page);
    const ways = {
      Space: () => page.keyboard.press("Space"),
      Enter: () => page.keyboard.press("Enter"),
      assistive: () => add.evaluate((el: HTMLElement) => el.click()),
    };
    for (const [way, activate] of Object.entries(ways)) {
      await field.tap();
      await expectTarget(page, add);
      const box = (await add.boundingBox())!;
      await compose(session, "ㄍㄨㄥ");
      await add.evaluate((el) => {
        Object.assign(window, { clicked: 0 });
        el.addEventListener("click", () => Object.assign(window, { clicked: 1 }), { once: true });
      });
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect(field).not.toBeFocused();
      await page.mouse.move(box.x + box.width / 2, box.y - 60);
      await page.mouse.up();
      expect(await page.evaluate(() => (window as unknown as { clicked: number }).clicked)).toBe(0);
      await expect(field).toHaveValue("ㄍㄨㄥ");

      await field.fill(`after ${way}`);
      await add.focus();
      await activate();
      await expect(notes.getByRole("button", { name: `Remove tag after ${way}` })).toHaveCount(1);
      await expect(field).toHaveValue("");
      await expect(field).toBeFocused();
    }
  });
});

test("1440px keeps the keys, the focus and the headings", async ({ page, context }) => {
  await openApp(page, "en");
  const trigger = page.getByTestId("open-zen-triage");
  await trigger.focus();
  await page.keyboard.press("f");
  const card = page.getByTestId("zen-card");
  const repo = (await card.getAttribute("data-repo"))!;
  await page.keyboard.press("n");
  const note = card.locator("textarea");
  await expect(note).toBeFocused();
  await page.keyboard.type("sx note");
  await expect(card.getByTestId("zen-note-fold")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("zen-triage")).toBeFocused();
  await expect(note).toHaveValue("sx note");
  await expect(card).toHaveAttribute("data-repo", repo);
  await page.keyboard.press("s");
  await expect(page.getByTestId("zen-handled")).toContainText("1");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await page.getByTestId("nav-library").click();
  await page.locator("li[data-repo]", { hasText: "sx note" }).locator(".library-row-name").click();
  const notes = page.getByTestId("drawer-notes");
  await expect(notes.locator("textarea")).toHaveValue("sx note");
  await page.keyboard.press("t");
  const field = notes.locator('input[aria-keyshortcuts="T"]');
  await expect(field).toBeFocused();
  await expect(notes.getByRole("button", { name: "Add tag", exact: true })).toHaveCount(0);
  await page.keyboard.type("keys");
  await page.keyboard.press("Enter");
  await expect(notes.getByRole("button", { name: "Remove tag keys" })).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await page.keyboard.type("keys");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("keys");
  await expect(notes.getByRole("status")).toBeVisible();
  for (const long of LONG_TAGS) {
    await field.fill(long);
    await field.press("Enter");
    await expect(notes.getByRole("button", { name: long })).toHaveCount(1);
    await expect(field).toHaveValue("");
  }

  // Some input methods mark their own Enter with nothing but the key code.
  const session = await context.newCDPSession(page);
  await compose(session, "ㄍㄨㄥ");
  await session.send("Input.insertText", { text: "工具" });
  await session.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 229,
  });
  await expect(field).toHaveValue("工具");
  await expect(notes.getByRole("button", { name: "Remove tag 工具", exact: true })).toHaveCount(0);
  await field.press("Enter");
  await expect(notes.getByRole("button", { name: "Remove tag 工具", exact: true })).toHaveCount(1);

  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  const section = page.locator('.settings-anchor[data-section="gist"]');
  await expect(section.getByRole("heading", { level: 2, name: "Cross-device sync" })).toBeVisible();
  await expect(section.getByRole("heading", { level: 3, name: "Gist sync" })).toBeVisible();
});
