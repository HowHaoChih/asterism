import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Discovery and export journeys: concept search in the command palette, the four export
 * formats, the taste timeline chart, the curator insights, the similar tools of the drawer and
 * the auto-curation rules. Fully offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: answered here, so nothing leaves the machine and no load error is logged. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;
const BLANK_IMAGE = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';

/** Just after the newest star of the demo snapshot: its last months never leave the timeline. */
const NOW = new Date("2026-12-18T12:00:00Z");

const DESKTOP = { width: 1440, height: 900 };
const LAPTOP = { width: 1024, height: 768 };
const PHONE = { width: 390, height: 844 };
type Viewport = typeof DESKTOP;

let blockedExternal: string[] = [];
let pageErrors: string[] = [];
let consoleErrors: string[] = [];

/**
 * Offline guard: every non-local request is aborted and recorded, except avatars.
 * The dev server's local bridge is stubbed, because it could reach a real model with the
 * developer's own keys and would make the app depend on the machine it runs on.
 */
test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  consoleErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  // Only the date is fixed; timers keep running.
  await page.clock.setFixedTime(NOW);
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
      return route.fulfill({ contentType: "image/svg+xml", body: BLANK_IMAGE });
    }
    blockedExternal.push(url);
    return route.abort();
  });
});

test.afterEach(() => {
  expect(blockedExternal, "external requests must stay at zero").toEqual([]);
  expect(pageErrors, "the page must not throw").toEqual([]);
  expect(consoleErrors, "the console must stay free of errors").toEqual([]);
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

async function openApp(page: Page, viewport: Viewport = DESKTOP): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

/** The sidebar on wide screens, the tab bar on narrow ones. */
async function goTo(page: Page, view: "library" | "people"): Promise<void> {
  await page
    .locator(`[data-testid="nav-${view}"]:visible, [data-testid="nav-${view}-mobile"]:visible`)
    .click();
}

const LIBRARY_ROW = 'li[data-testid^="library-"][data-repo]';
const libraryRow = (page: Page, repo: string) =>
  page.locator(`li[data-testid^="library-"][data-repo="${repo}"]`);

async function openLibrary(page: Page, viewport?: Viewport): Promise<void> {
  await openApp(page, viewport);
  await goTo(page, "library");
  await expect(page.locator(LIBRARY_ROW).first()).toBeVisible();
}

async function openTaste(page: Page): Promise<void> {
  await goTo(page, "people");
  await page.locator('[role="tab"][id$="-taste"]').click();
  await expect(page.getByTestId("taste-chart")).toBeVisible();
  await expect(page.getByTestId("curator-insights")).toBeVisible();
}

const palette = (page: Page) => page.getByTestId("command-palette");
const paletteInput = (page: Page) => palette(page).getByRole("combobox");
const repoOptions = (page: Page) => palette(page).locator('[role="option"][data-key^="repo:"]');

async function searchPalette(page: Page, query: string): Promise<void> {
  // The desktop Chrome device profile reports Windows, so the chord is Ctrl+K.
  await page.keyboard.press("Control+k");
  await paletteInput(page).fill(query);
}

async function openExport(page: Page): Promise<Locator> {
  await page.getByTestId("library-export").click();
  // Every locale keeps the product name and the format of this one entry in English.
  await page.getByRole("button", { name: /Awesome List .*Markdown/ }).click();
  const dialog = page.getByTestId("library-awesome-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openRules(page: Page): Promise<Locator> {
  await page.getByTestId("library-organize").click();
  await page.getByTestId("library-curation").click();
  const dialog = page.getByTestId("library-curation-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openLibraryDrawer(page: Page, repo: string): Promise<Locator> {
  await libraryRow(page, repo).locator(".library-row-name").click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toHaveAttribute("data-repo", repo);
  return drawer;
}

// ---------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------

/** Neither the document nor the page's own scroll area is wider than what it shows. */
async function expectNoPageOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() =>
    [document.documentElement, document.querySelector("main")!].map(
      (el) => el.scrollWidth - el.clientWidth,
    ),
  );
  expect(overflow, "the page scrolls sideways").toEqual([0, 0]);
}

/**
 * The surface is inside the window, and neither it nor one of its direct parts scrolls sideways.
 * Polled, because a surface may still be sliding in.
 */
async function expectFits(surface: Locator): Promise<void> {
  await expect
    .poll(
      () =>
        surface.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const parts = [el, ...el.children];
          return {
            cutOffLeft: box.left < 0,
            cutOffRight: box.right > window.innerWidth,
            tooWide: parts.filter((part) => part.scrollWidth > part.clientWidth).length,
          };
        }),
      { message: "the surface or its content is too wide" },
    )
    .toEqual({ cutOffLeft: false, cutOffRight: false, tooWide: 0 });
}

const BROKEN_VALUE = /NaN|undefined|Infinity|\[object/;

async function percentages(items: Locator): Promise<number[]> {
  const texts = await items.allInnerTexts();
  return texts.map((text) => Number(/(\d+)%/.exec(text)?.[1] ?? Number.NaN));
}

const descending = (values: number[]) => [...values].sort((a, b) => b - a);

// ---------------------------------------------------------------------------
// 1. Command palette
// ---------------------------------------------------------------------------

test.describe("command palette: concept search", () => {
  test("a concept finds repositories that do not contain its words", async ({ page }) => {
    const query = "headless browser testing";
    await openApp(page);
    await searchPalette(page, query);

    const options = repoOptions(page);
    await expect(options.filter({ hasText: "puppeteer/puppeteer" })).toBeVisible();
    await expect(options.filter({ hasText: "lightpanda-io/browser" })).toBeVisible();
    for (const text of await options.allInnerTexts()) {
      expect(text.toLowerCase()).not.toContain(query);
    }

    // No literal match, so every result carries its score, best first.
    const badges = options.getByTestId("semantic-badge");
    await expect(badges).toHaveCount(await options.count());
    const scores = await percentages(badges);
    for (const score of scores) {
      expect(score).toBeGreaterThan(0);
      expect(score).toBeLessThanOrEqual(100);
    }
    expect(scores).toEqual(descending(scores));
  });

  test("Enter opens the drawer of the best concept match", async ({ page }) => {
    await openApp(page);
    await searchPalette(page, "headless browser testing");
    const best = palette(page).locator('[role="option"][aria-selected="true"]');
    await expect(best.getByTestId("semantic-badge")).toBeVisible();
    const repo = ((await best.getAttribute("data-key")) ?? "").replace("repo:", "");
    expect(repo).toContain("/");

    await page.keyboard.press("Enter");
    await expect(palette(page)).toHaveCount(0);
    const drawer = page.getByTestId("triage-drawer");
    await expect(drawer).toHaveAttribute("data-repo", repo);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });

  test("a Chinese concept finds English repositories", async ({ page }) => {
    await openApp(page);
    await searchPalette(page, "瀏覽器自動化");
    const found = repoOptions(page).filter({ hasText: "browserbase/stagehand" });
    await expect(found.getByTestId("semantic-badge")).toHaveText(/\d+%/);
  });

  test("literal matches come first and carry no score", async ({ page }) => {
    await openApp(page);
    await searchPalette(page, "penetration testing");
    await expect(repoOptions(page).getByTestId("semantic-badge").first()).toBeVisible();
    const scored = await repoOptions(page).evaluateAll((options) =>
      options.map((option) => option.querySelector('[data-testid="semantic-badge"]') !== null),
    );
    expect(scored[0]).toBe(false);
    expect(scored, "a concept match stands before a literal one").toEqual(
      [...scored].sort((a, b) => Number(a) - Number(b)),
    );
  });
});

// ---------------------------------------------------------------------------
// 2. Export formats
// ---------------------------------------------------------------------------

/** Parses XML with the browser's own parser, which reports any syntax error. */
function parseXml(page: Page, xml: string) {
  return page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, "application/xml");
    const root = doc.documentElement;
    return {
      error: doc.querySelector("parsererror")?.textContent ?? null,
      root: root.localName,
      namespace: root.namespaceURI,
      version: root.getAttribute("version"),
      entries: Array.from(root.children).filter((el) => el.localName === "entry").length,
      feeds: Array.from(doc.querySelectorAll("outline[xmlUrl]"), (el) => el.getAttribute("xmlUrl")),
    };
  }, xml);
}

test.describe("Library: export formats", () => {
  test("the four tabs preview valid documents", async ({ page }) => {
    await openLibrary(page);
    const repos = await page
      .locator(LIBRARY_ROW)
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-repo") ?? ""));
    const dialog = await openExport(page);
    const preview = dialog.getByTestId("library-awesome-preview");
    const content = async () => (await preview.textContent()) ?? "";
    await expect(dialog.getByRole("tab")).toHaveCount(4);

    await expect(dialog.getByRole("tab", { name: "Awesome List" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(preview).toContainText(/^# /);
    const awesome = await content();
    for (const repo of repos) expect(awesome).toContain(`https://github.com/${repo}`);

    await dialog.getByRole("tab", { name: "Obsidian" }).click();
    await expect(preview).toContainText(/^---\n/);
    const obsidian = await content();
    const frontmatter = /^---\n([\s\S]+?)\n---\n/.exec(obsidian)?.[1] ?? "";
    expect(frontmatter).not.toBe("");
    // Every line is a `key: value` pair or an item of the list above it.
    for (const line of frontmatter.split("\n")) expect(line).toMatch(/^([\w-]+:( .+)?|\s*- .+)$/);
    for (const repo of repos) expect(obsidian).toContain(`https://github.com/${repo}`);

    await dialog.getByRole("tab", { name: "Atom XML" }).click();
    await expect(preview).toContainText('<feed xmlns="http://www.w3.org/2005/Atom"');
    expect(await parseXml(page, await content())).toMatchObject({
      error: null,
      root: "feed",
      namespace: "http://www.w3.org/2005/Atom",
      entries: repos.length,
    });

    await dialog.getByRole("tab", { name: "OPML" }).click();
    await expect(preview).toContainText('<opml version="2.0">');
    const opml = await parseXml(page, await content());
    expect(opml).toMatchObject({ error: null, root: "opml", version: "2.0" });
    expect(opml.feeds.length).toBeGreaterThan(0);
    for (const feed of opml.feeds) expect(feed).toMatch(/^https:\/\/github\.com\/[\w-]+\.atom$/);
  });

  test("the arrow keys switch formats, and Escape returns the focus", async ({ page }) => {
    await openLibrary(page);
    const dialog = await openExport(page);
    await dialog.getByRole("tab", { name: "Awesome List" }).focus();
    for (const name of ["Obsidian", "Atom XML", "OPML"]) {
      await page.keyboard.press("ArrowRight");
      const tab = dialog.getByRole("tab", { name });
      await expect(tab).toBeFocused();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("library-export")).toBeFocused();
  });

  test("each format downloads exactly what it previews", async ({ page }) => {
    await openLibrary(page);
    const dialog = await openExport(page);
    for (const [name, filename] of [
      ["Awesome List", "awesome-stars.md"],
      ["Obsidian", "asterism-stars.md"],
      ["Atom XML", "asterism-stars.atom.xml"],
      ["OPML", "asterism-tastemakers.opml"],
    ] as const) {
      const tab = dialog.getByRole("tab", { name });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      const shown = await dialog.getByTestId("library-awesome-preview").textContent();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        dialog.getByRole("button", { name: /^下載/ }).click(),
      ]);
      expect(download.suggestedFilename()).toBe(filename);
      const chunks: Buffer[] = [];
      for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
      expect(Buffer.concat(chunks).toString("utf8").replace(/^\ufeff/, "")).toBe(shown);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Taste timeline chart
// ---------------------------------------------------------------------------

test.describe("People: taste timeline chart", () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`the drawing has only real numbers at ${viewport.width}px`, async ({ page }) => {
      await openApp(page, viewport);
      await openTaste(page);
      const chart = page.getByTestId("taste-chart");

      await expect(chart.getByTestId("taste-chart-curve")).toHaveAttribute("d", /^M[\d.]+ [\d.]+C/);
      await expect(chart.getByTestId("taste-chart-area")).toHaveAttribute("d", /Z$/);
      const attributes = await chart
        .locator("svg, svg *")
        .evaluateAll((nodes) =>
          nodes.flatMap((node) => Array.from(node.attributes, (a) => `${a.name}="${a.value}"`)),
        );
      expect(attributes.filter((attribute) => BROKEN_VALUE.test(attribute))).toEqual([]);

      // One point per month, from left to right, all inside the drawing.
      const { points, months, width, height } = await chart.locator("svg").evaluate((svg) => ({
        points: Array.from(svg.querySelectorAll("circle"), (c) => [c.cx.baseVal.value, c.cy.baseVal.value]),
        months: svg.querySelectorAll("[data-month]").length,
        width: svg.clientWidth,
        height: svg.clientHeight,
      }));
      expect(months).toBeGreaterThan(2);
      expect(points).toHaveLength(months);
      points.forEach(([x, y], i) => {
        expect(x).toBeGreaterThan(i === 0 ? 0 : points[i - 1][0]);
        expect(x).toBeLessThan(width);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(height);
      });
      expect(new Set(points.map(([, y]) => y)).size, "the curve is flat").toBeGreaterThan(1);
      await expectNoPageOverflow(page);
    });
  }

  test("the keyboard walks the months and nothing on the page moves", async ({ page }) => {
    await openApp(page);
    await openTaste(page);
    const chart = page.getByTestId("taste-chart");
    const slider = chart.getByTestId("taste-chart-slider");
    const readout = chart.getByTestId("taste-chart-readout");
    const months = await chart
      .locator("[data-month]")
      .evaluateAll((groups) => groups.map((group) => group.getAttribute("data-month") ?? ""));
    const last = months.length;
    await page.evaluate(() => document.fonts.ready);
    await slider.scrollIntoViewIfNeeded();
    await slider.focus();

    const layout = () =>
      page.evaluate(() => {
        const main = document.querySelector("main")!;
        const box = document.querySelector('[data-testid="taste-chart"]')!.getBoundingClientRect();
        return [main.scrollHeight, main.scrollTop, box.top, box.height];
      });
    const before = await layout();

    const expectMonth = async (position: number) => {
      const [year, month] = months[position - 1].split("-").map(Number);
      await expect(slider).toHaveAttribute("aria-valuenow", String(position));
      // The readout, its spoken twin and the marked point agree on the month.
      await expect(readout).toContainText(`${year}年${month}月`);
      await expect(slider).toHaveAttribute("aria-valuetext", new RegExp(`^${year}年${month}月, `));
      await expect(chart.getByTestId("taste-chart-point").nth(position - 1)).toHaveAttribute(
        "data-active",
        "",
      );
      await expect(chart.locator("[data-active]")).toHaveCount(1);
      expect(await readout.innerText()).not.toMatch(BROKEN_VALUE);
      expect(await layout(), `the page moved at ${months[position - 1]}`).toEqual(before);
    };

    await expectMonth(last);
    await page.keyboard.press("ArrowRight");
    await expectMonth(last); // The end is a stop, not a wrap.
    await page.keyboard.press("ArrowLeft");
    await expectMonth(last - 1);
    await page.keyboard.press("Home");
    await expectMonth(1);
    await page.keyboard.press("ArrowLeft");
    await expectMonth(1);
    for (let position = 2; position <= last; position += 1) {
      await page.keyboard.press("ArrowRight");
      await expectMonth(position);
    }
    await page.keyboard.press("Home");
    await page.keyboard.press("End");
    await expectMonth(last);
  });
});

// ---------------------------------------------------------------------------
// 4. Curator insights
// ---------------------------------------------------------------------------

test.describe("People: curator insights", () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`scouts have real scores and fit ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await openApp(page, viewport);
      await openTaste(page);
      const card = page.getByTestId("curator-insights");
      const rows = card.getByTestId("curator-scouts").locator("tbody tr");
      expect(await rows.count()).toBeGreaterThan(1);

      const scouts = await rows.evaluateAll((items) =>
        items.map((row) => ({
          login: row.querySelector("[data-curator]")?.getAttribute("data-curator") ?? "",
          cells: Array.from(row.querySelectorAll("td"), (cell) => cell.innerText.trim()),
          bar: row.querySelector<HTMLElement>('[data-testid="scout-bar"]')?.style.width ?? "",
        })),
      );
      for (const { login, cells, bar } of scouts) {
        expect(login).toMatch(/^[\w-]+$/);
        const [lead, first, score] = cells;
        expect(lead, `lead of @${login}`).toMatch(/^\+\d+(\.\d)? 天$/);
        expect(first, `first / shared of @${login}`).toMatch(/^\d+\/\d+$/);
        const [firsts, shared] = first.split("/").map(Number);
        expect(firsts).toBeLessThanOrEqual(shared);
        // 50 is neither early nor late, and only early curators are listed.
        expect(score, `score of @${login}`).toMatch(/^\d+$/);
        expect(Number(score)).toBeGreaterThanOrEqual(50);
        expect(Number(score)).toBeLessThanOrEqual(100);
        expect(Math.abs(Number.parseFloat(bar) - Number(score))).toBeLessThanOrEqual(0.5);
      }
      const scores = scouts.map(({ cells }) => Number(cells[2]));
      expect(scores).toEqual(descending(scores));

      expect(await card.innerText()).not.toMatch(BROKEN_VALUE);
      await expectFits(card);
      await expectNoPageOverflow(page);
    });
  }
});

// ---------------------------------------------------------------------------
// 5. Similar tools in the drawer
// ---------------------------------------------------------------------------

test.describe("drawer: similar tools of the library", () => {
  const REPO = "google-labs-code/stitch-skills";

  test("matches come from the library with a percentage, best first", async ({ page }) => {
    await openLibrary(page);
    const library = await page
      .locator(LIBRARY_ROW)
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-repo")));
    const drawer = await openLibraryDrawer(page, REPO);
    const items = drawer.getByTestId("drawer-similar").locator("li[data-repo]");
    await expect(items.first()).toBeVisible();

    const scores = await percentages(items);
    expect(scores.length).toBeGreaterThan(1);
    for (const score of scores) {
      expect(score).toBeGreaterThan(0);
      expect(score).toBeLessThanOrEqual(100);
    }
    expect(scores).toEqual(descending(scores));
    for (const item of await items.all()) {
      const name = await item.getAttribute("data-repo");
      expect(name).not.toBe(REPO);
      expect(library).toContain(name);
      // The reason for the match is named, not only counted.
      expect(await item.locator("[data-concept]").count()).toBeGreaterThan(0);
    }

    // A match opens in place.
    const next = (await items.first().getAttribute("data-repo")) ?? "";
    await items.first().getByRole("button").first().click();
    await expect(drawer).toHaveAttribute("data-repo", next);
  });

  test("Compare opens both repositories side by side", async ({ page }) => {
    await openLibrary(page);
    const drawer = await openLibraryDrawer(page, REPO);
    const item = drawer.getByTestId("drawer-similar").locator("li[data-repo]").first();
    const other = (await item.getAttribute("data-repo")) ?? "";
    const compare = item.getByRole("button", { name: `並排比較 ${REPO} 與 ${other}` });
    await compare.click();

    const dialog = page.getByTestId("library-compare-dialog");
    await expect(dialog).toBeInViewport({ ratio: 1 });
    const columns = dialog.locator("thead th");
    await expect(columns).toHaveCount(2);
    const compared = (await columns.allInnerTexts()).map((name) => name.replace(/\s/g, ""));
    expect(compared.sort()).toEqual([REPO, other].sort());
    await expect(dialog.getByTestId("compare-stars").locator("td")).toHaveCount(2);
    expect(await dialog.innerText()).not.toMatch(BROKEN_VALUE);

    // Escape closes one layer at a time.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await expect(compare).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// 6. Auto-curation rules
// ---------------------------------------------------------------------------

/** All numbers of a text, in order. */
const numbers = (text: string) => (text.match(/\d+/g) ?? []).map(Number);

test.describe("Library: auto rules", () => {
  test("switching a rule off and on updates the dry run at once", async ({ page }) => {
    await openLibrary(page);
    const dialog = await openRules(page);
    const summary = dialog.getByTestId("curation-summary");
    const rule = dialog.getByTestId("curation-rule-builtin-learning-resources");
    const toggle = rule.getByRole("switch").or(rule.getByRole("checkbox"));
    await expect(rule).toContainText(/命中 [1-9]\d* 個/);
    const before = await summary.innerText();
    const [total, matched] = numbers(before);
    expect(total).toBe(await page.locator(LIBRARY_ROW).count());

    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(rule).toContainText("已停用");
    await expect.poll(async () => numbers(await summary.innerText())[1]).toBeLessThan(matched);
    expect(numbers(await summary.innerText())[0]).toBe(total);

    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect.poll(() => summary.innerText()).toBe(before);

    // A dry run writes nothing.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: /^#learning/ })).toHaveCount(0);
  });

  test("a custom rule is created, applied and undone", async ({ page }) => {
    await openLibrary(page);
    const languages = await page
      .locator(LIBRARY_ROW)
      .evaluateAll((rows) =>
        rows.map((row) => [
          row.getAttribute("data-repo") ?? "",
          row.querySelector(".library-row-language")?.textContent?.trim() ?? "",
        ]),
      );
    const expected = languages.filter(([, language]) => language === "Python").map(([repo]) => repo);
    expect(expected.length).toBeGreaterThan(1);
    const tagged = page.locator(LIBRARY_ROW).filter({ hasText: "#gate-python" });
    const tagFilter = page.getByRole("button", { name: /^#gate-python/ });
    const list = page.getByRole("button", { name: /^守門清單/ });

    let dialog = await openRules(page);
    // Only the new rule may write, so that the outcome is its own.
    for (const toggle of await dialog.locator('li[data-testid^="curation-rule-"] input').all()) {
      await toggle.click();
      await expect(toggle).not.toBeChecked();
    }
    const apply = dialog.getByRole("button", { name: "套用", exact: true });
    await expect(apply).toBeDisabled();

    await dialog.getByRole("button", { name: "新增規則" }).click();
    const form = dialog.getByTestId("curation-rule-form");
    await form.getByLabel("規則名稱").fill("Python 守門");
    await form.getByRole("button", { name: "儲存規則" }).click();
    // Incomplete: the form says so and stays open.
    await expect(form.getByRole("alert")).toBeVisible();
    await form.getByLabel("程式語言").fill("Python");
    await form.getByLabel("新增標籤").fill("Gate Python");
    await form.getByLabel("加入清單").fill("守門清單");
    await form.getByRole("button", { name: "儲存規則" }).click();
    await expect(form).toHaveCount(0);
    const count = expected.length;
    await expect(dialog.getByTestId("curation-rule-custom-1")).toContainText(`命中 ${count} 個`);
    await expect(dialog.getByTestId("curation-summary")).toContainText(
      `將為 ${count} 個專案新增 ${count} 個標籤、${count} 筆清單歸類`,
    );

    await apply.click();
    const status = dialog.getByTestId("curation-status");
    await expect(status).toHaveText(
      `已為 ${count} 個專案新增 ${count} 個標籤、${count} 筆清單歸類。`,
    );
    await expect(apply).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(tagged).toHaveCount(count);
    for (const repo of expected) await expect(libraryRow(page, repo)).toContainText("#gate-python");
    await expect(tagFilter).toBeVisible();
    await list.click();
    await expect(page.locator(LIBRARY_ROW)).toHaveCount(count);
    await page.getByTestId("library-list-all").click();

    // The rule and its undo are still there when the dialog opens again.
    dialog = await openRules(page);
    await dialog.getByRole("button", { name: "復原" }).click();
    await expect(dialog.getByTestId("curation-status")).toContainText("已復原");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(tagged).toHaveCount(0);
    await expect(tagFilter).toHaveCount(0);
    await expect(list).toHaveCount(0);
    // Tags the reader had before stay.
    await expect(libraryRow(page, "x18n-dev/x18n")).toContainText("#devtools #i18n");
    await expect(page.locator(LIBRARY_ROW)).toHaveCount(languages.length);
  });

  test("Escape closes the dialog and returns the focus to the menu button", async ({ page }) => {
    await openLibrary(page);
    const trigger = page.getByTestId("library-organize");
    await trigger.focus();
    await page.keyboard.press("Enter");
    // Three items for the tags come first.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("Tab");
    await expect(page.getByTestId("library-curation")).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("library-curation-dialog");
    await expect(dialog).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});

test.describe("Library toolbar at 1024x768", () => {
  for (const locale of ["zh-TW", "en-US"]) {
    test.describe(locale, () => {
      test.use({ locale });

      test("header and tabs stay on one line each", async ({ page }) => {
        await openLibrary(page, LAPTOP);
        await expect(page.getByTestId("library-match-stack")).toBeInViewport({ ratio: 1 });
        const rows = await page.locator("header.page-chrome").evaluate((header) =>
          [".page-header-row", ".page-tabs-row"].map((selector) => {
            const row = header.querySelector<HTMLElement>(selector)!;
            const box = row.getBoundingClientRect();
            const controls = Array.from(
              row.querySelectorAll<HTMLElement>("h1, button, input"),
              (el) => el.getBoundingClientRect(),
            ).filter((rect) => rect.width > 0);
            const middle = box.top + box.height / 2;
            // A label on two lines has text boxes at two heights.
            const wrapped = Array.from(row.querySelectorAll("h1, button")).filter((el) => {
              const range = document.createRange();
              range.selectNodeContents(el);
              const lines = Array.from(range.getClientRects()).filter((r) => r.width > 1);
              return lines.some((a) => lines.some((b) => b.top >= a.bottom));
            });
            return {
              overflow: row.scrollWidth - row.clientWidth,
              controls: controls.length,
              offLine: controls.filter((r) => r.top > middle || r.bottom < middle).length,
              wrapped: wrapped.map((el) => el.textContent),
            };
          }),
        );
        for (const row of rows) {
          expect(row.controls).toBeGreaterThan(2);
          expect(row).toMatchObject({ overflow: 0, offLine: 0, wrapped: [] });
        }
        await expectNoPageOverflow(page);
      });
    });
  }
});

test.describe("Library search on a phone", () => {
  for (const [width, minimum] of [[360, 180], [390, 200]] as const) {
    test(`has room for a query at ${width}px`, async ({ page }) => {
      await openLibrary(page, { width, height: 844 });
      const header = page.locator(".page-header-row");
      const search = header.getByRole("searchbox");
      await search.fill("lang:rust stars:>500");
      const room = await search.evaluate((input) => {
        const style = getComputedStyle(input);
        // Not clientWidth: since Chromium 161 it leaves out the padding of a text input.
        return [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]
          .reduce((width, side) => width - parseFloat(side), input.getBoundingClientRect().width);
      });
      expect(room).toBeGreaterThanOrEqual(minimum);
      const [title, exporter, field] = await Promise.all(
        [header.getByRole("heading"), page.getByTestId("library-export"), search].map((item) =>
          item.boundingBox(),
        ),
      );
      // The title is for screen readers only; the field and the export share one line.
      expect(title!.width).toBeLessThanOrEqual(1);
      expect(Math.abs(field!.y + field!.height / 2 - exporter!.y - exporter!.height / 2)).toBeLessThan(2);
      expect(field!.x + field!.width).toBeLessThanOrEqual(exporter!.x);
      await expectNoPageOverflow(page);
    });
  }
});

// ---------------------------------------------------------------------------
// 7. Languages and themes
// ---------------------------------------------------------------------------

/** Opens the six panels one after the other and measures each. */
async function expectPanelsFit(page: Page): Promise<void> {
  await searchPalette(page, "headless browser testing");
  await expect(palette(page).getByTestId("semantic-badge").first()).toBeVisible();
  await expectFits(palette(page).locator(".dialog-surface"));
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);

  await goTo(page, "library");
  await expect(page.locator(LIBRARY_ROW).first()).toBeVisible();
  await expectNoPageOverflow(page);

  const exporter = await openExport(page);
  for (const tab of await exporter.getByRole("tab").all()) {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expectFits(exporter);
  }
  await page.keyboard.press("Escape");
  await expect(exporter).toHaveCount(0);

  const rules = await openRules(page);
  await expectFits(rules);
  await page.keyboard.press("Escape");
  await expect(rules).toHaveCount(0);

  const drawer = await openLibraryDrawer(page, "google-labs-code/stitch-skills");
  const similar = drawer.getByTestId("drawer-similar");
  await similar.scrollIntoViewIfNeeded();
  // The rows reach into the padding of the drawer on purpose; its scroll area must hold them.
  await expectFits(similar.locator('xpath=ancestor::*[contains(@class, "overflow-y-auto")][1]'));
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  await openTaste(page);
  for (const id of ["taste-chart", "curator-insights"]) {
    const panel = page.getByTestId(id);
    await expectFits(panel);
    expect(await panel.innerText()).not.toMatch(BROKEN_VALUE);
  }
  await expectNoPageOverflow(page);
}

test.describe("all six panels in every language", () => {
  for (const { locale, lang, theme } of [
    { locale: "zh-TW", lang: "zh-TW", theme: "dark" },
    { locale: "zh-TW", lang: "zh-TW", theme: "light" },
    { locale: "en-US", lang: "en", theme: "dark" },
    { locale: "en-US", lang: "en", theme: "light" },
    { locale: "zh-CN", lang: "zh-CN", theme: "dark" },
    { locale: "ja-JP", lang: "ja", theme: "light" },
    { locale: "ko-KR", lang: "ko", theme: "dark" },
  ] as const) {
    test.describe(`${lang}, ${theme}`, () => {
      test.use({ locale });

      test("nothing overflows on a desktop and on a phone", async ({ page }) => {
        // Every panel twice, on one page load.
        test.slow();
        await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
        await openApp(page);
        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        for (const viewport of [DESKTOP, PHONE]) {
          await test.step(`${viewport.width}px`, async () => {
            await page.setViewportSize(viewport);
            await expectPanelsFit(page);
          });
        }
      });
    });
  }
});
