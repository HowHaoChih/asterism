import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** Manifest match, view templates and the changelog on the demo library, in both themes, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const BASELINE_KEY = "asterism:library-changelog-baseline";
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** Neither the page nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page, testId?: string) {
  await settle(page);
  const wide = await page.evaluate((id) => {
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    const dialog = id ? document.querySelector(`[data-testid="${id}"]`)! : null;
    return {
      page: root.scrollWidth - root.clientWidth,
      main: main.scrollWidth - main.clientWidth,
      dialog: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
      blocks: [...(dialog?.querySelectorAll("button, p, li, section, input, textarea") ?? [])]
        .filter((el) => !el.closest(".overflow-x-auto, [role=tablist]"))
        .filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return left < -0.5 || right > root.clientWidth + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  }, testId);
  expect(wide, testId ?? "page").toEqual({ page: 0, main: 0, dialog: 0, blocks: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`library tools work in a ${width}px ${theme} window`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.getByTestId(width < 640 ? "nav-library-mobile" : "nav-library").click();
      await expectFits(page);

      // A stack made of a saved project and an unknown one.
      const tracked = (await page.locator(".library-row").first().getAttribute("data-repo"))!;
      await page.getByTestId("library-match-stack").click();
      const stack = page.getByTestId("stack-manifest-modal");
      await stack
        .getByTestId("stack-manifest-paste")
        .fill(`module demo\n\nrequire (\n  github.com/${tracked} v1.0.0\n  github.com/acme/unknown v0.1.0\n)\n`);
      await stack.getByTestId("stack-manifest-analyze").click();
      await expect(stack.getByTestId("stack-manifest-coverage-value")).toHaveText("50%");
      await expectFits(page, "stack-manifest-modal");
      await stack.getByTestId("stack-manifest-open-repo").first().click();
      await expect(page.getByTestId("triage-drawer")).toHaveAttribute("data-repo", tracked);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("triage-drawer")).toHaveCount(0);

      // Install a template and open the view it made.
      // On a phone the lists and views are in the filter sheet.
      const openRail = async () => {
        if (width < 640) await page.getByTestId("library-filter-button").click();
      };
      await openRail();
      await page.getByTestId("library-view-kits").click();
      const kits = page.getByTestId("saved-view-kit-picker-modal");
      await expect(kits).toBeVisible();
      await expectFits(page, "saved-view-kit-picker-modal");
      await kits.getByTestId("saved-view-kit-picker-install-recommended").click();
      await expect(page.getByTestId("toast-region")).toContainText("已加入已存檢視");
      await page.keyboard.press("Escape");
      await openRail();
      const views = page.getByTestId("library-saved-views").locator("[aria-pressed]");
      await expect(views.first()).toBeVisible();
      await views.first().click();
      await expect(page.locator(".library-row").first()).toBeVisible();
      await expectFits(page);

      // A baseline from another time: one project was open source and not archived yet.
      await page.evaluate(
        ([key, name]) =>
          localStorage.setItem(
            key!,
            JSON.stringify({
              savedAt: "2026-11-01T08:00:00.000Z",
              repos: [
                [name, 1, 0, "MIT", 0],
                ["an-owner-with-quite-a-long-name/a-repository-with-an-even-longer-name", 5, 0, "MIT", 0],
              ],
            }),
          ),
        [BASELINE_KEY, tracked],
      );
      await page.getByTestId("library-organize").click();
      await page.getByTestId("library-cleanup").click();
      await page.getByRole("tab", { name: "館藏異動與授權風險" }).click();
      await expect(page.getByTestId("changelog-license-row")).toHaveCount(1);
      await expectFits(page, "library-cleanup-dialog");
      await page.getByRole("tab", { name: /^名單/ }).click();
      await expect(page.getByTestId("changelog-removed-repo")).toHaveCount(1);
      await expectFits(page, "library-cleanup-dialog");
      await page.getByTestId("changelog-save-baseline").click();
      await page.getByTestId("changelog-compare").click();
      await expect(page.getByTestId("star-library-changelog-calm")).toBeVisible();
      await expectFits(page, "library-cleanup-dialog");
    });
  }
}
