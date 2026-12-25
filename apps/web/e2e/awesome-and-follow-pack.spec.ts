import { expect, test, type Locator, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The Awesome List import and the follow pack studio on a desktop and a phone, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

async function openApp(page: Page, theme: string) {
  await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

/** Neither the page nor the dialog may scroll sideways, and the dialog stays on screen. */
async function expectFits(page: Page, dialog?: Locator) {
  await settle(page);
  const pageOverflow = await page.evaluate(() =>
    Math.max(
      ...[document.documentElement, document.querySelector("main")!].map(
        (el) => el.scrollWidth - el.clientWidth,
      ),
    ),
  );
  expect(pageOverflow).toBeLessThanOrEqual(0.5);
  if (!dialog) return;
  const overflow = await dialog.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    // The preview block scrolls on its own by design; the panes around it must not.
    const panes = [el, ...el.querySelectorAll(".overflow-y-auto")];
    return Math.max(
      ...panes.map((pane) => pane.scrollWidth - pane.clientWidth),
      -rect.left,
      rect.right - window.innerWidth,
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
}

const LIST = `# Awesome Things
## Databases / Embedded and otherwise rather long section names
- [Tiny](https://github.com/acme/a-repository-with-quite-a-long-name-indeed) - A small database.
## Command Line
- [Shell](https://github.com/acme/shell) - A shell.`;

const PACK = JSON.stringify({
  schema: "asterism.followpack.v1",
  title: "Theirs",
  createdAt: "2026-12-01T00:00:00.000Z",
  curators: [
    { login: "a-curator-with-quite-a-long-login-name", pitch: "Finds small tools early." },
    { login: "acme-curator", focusAreas: ["rust", "databases"] },
  ],
});

for (const locale of ["zh-TW", "zh-CN", "en-US", "ja-JP", "ko-KR"]) {
  test.describe(`People header, ${locale}`, () => {
    test.use({ locale });

    test("the actions never cover each other and nothing spills", async ({ page }) => {
      await openApp(page, "light");
      await page.getByTestId("nav-people").click();
      const row = page.locator("header.page-chrome .page-header-row");
      await expect(row.getByTestId("people-export")).toBeVisible();
      for (const width of [1440, 1024, 768, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const gaps = await row.evaluate((el) => {
          const boxes = [...el.querySelectorAll("h1, button")].map((b) => b.getBoundingClientRect());
          return boxes.slice(1).map((box, i) => box.left - boxes[i].right);
        });
        expect(gaps.length).toBeGreaterThanOrEqual(3);
        expect(Math.min(...gaps), `${width}px`).toBeGreaterThanOrEqual(4);
        await expectFits(page);
        const spill = await page
          .locator('li[data-testid^="coldstart-pack-"]')
          .evaluateAll((cards) => cards.map((card) => card.scrollWidth - card.clientWidth));
        expect(Math.max(...spill), `Starter Packs, ${width}px`).toBeLessThanOrEqual(0);
      }
      // The result of an export stays readable on the phone.
      await page.getByTestId("people-export").click();
      await page.getByTestId("people-export-opml").click();
      await expect(page.getByTestId("people-export-status")).toBeInViewport({ ratio: 1 });
      await expectFits(page);
    });
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`${width}px, ${theme}`, () => {
      test.use({ viewport: { width, height } });
      const nav = (id: string) => (width < 768 ? `nav-${id}-mobile` : `nav-${id}`);

      test("Awesome List: paste, check, save with tags", async ({ page }) => {
        await openApp(page, theme);
        await page.getByTestId(nav("library")).click();
        await page.getByRole("button", { name: "匯入星標" }).first().click();
        await expectFits(page, page.getByTestId("library-import-dialog"));
        await page.getByTestId("library-import-awesome").click();
        const dialog = page.getByTestId("awesome-list-import-modal");
        await dialog.getByTestId("awesome-import-markdown").fill(LIST);
        await expect(dialog.getByTestId("awesome-import-list").getByRole("checkbox")).toHaveCount(2);
        await expectFits(page, dialog);
        await dialog.getByTestId("awesome-import-confirm").click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId("toast-region")).toContainText("2");
        await expectFits(page);
      });

      test("follow pack: export, then import new people", async ({ page }) => {
        await openApp(page, theme);
        await page.getByTestId(nav("people")).click();
        await expectFits(page);
        await page.getByTestId("people-export").click();
        await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
        await expectFits(page);
        await page.getByTestId("open-follow-pack").click();
        const dialog = page.getByTestId("follow-pack-dialog");
        await expect(dialog.getByTestId("follow-pack-export-preview")).toContainText(
          "asterism.followpack.v1",
        );
        await expectFits(page, dialog);
        await dialog.locator("#follow-pack-tab-import").click();
        await dialog.locator("#follow-pack-import-input").fill(PACK);
        await expect(dialog.getByRole("listitem")).toHaveCount(2);
        await expectFits(page, dialog);
        await dialog.getByRole("button", { name: "確認匯入" }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId("toast-region")).toContainText("2");
        await expect(page.locator('tr[data-login="acme-curator"]')).toHaveCount(1);
        await expectFits(page);
      });
    });
  }
}
