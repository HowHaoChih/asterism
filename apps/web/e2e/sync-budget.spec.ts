import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The GitHub sync budget in Settings: desktop and phone, both themes, all languages, no network. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
let pageErrors: string[] = [];

type Quota = { limit: number; remaining: number; minutes: number };

/** Answers `GET /rate_limit` and blocks everything else that leaves this machine. */
async function mockGitHub(page: Page, quota: { core: Quota; search?: Quota; graphql?: Quota }) {
  const calls: string[] = [];
  const mock = { fail: false, calls };
  const figures = ({ limit, remaining, minutes }: Quota) => ({
    limit,
    remaining,
    used: limit - remaining,
    reset: Math.floor(Date.now() / 1000) + minutes * 60,
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (url === "https://api.github.com/rate_limit") {
      calls.push(url);
      if (mock.fail) return route.abort();
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          resources: {
            core: figures(quota.core),
            search: figures(quota.search ?? { limit: 10, remaining: 10, minutes: 1 }),
            graphql: figures(quota.graphql ?? { limit: 0, remaining: 0, minutes: 60 }),
          },
        },
      });
    }
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
  return mock;
}

async function openSettings(page: Page, width: number) {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.getByTestId(width < 640 ? "nav-settings-mobile" : "nav-settings").click();
  if (width < 768) await page.getByTestId("settings-mobile-github").click();
  const section = page.getByTestId("sync-budget-section");
  await section.scrollIntoViewIfNeeded();
  return { section, toggle: section.getByTestId("sync-budget-toggle") };
}

async function expectNoOverflow(page: Page) {
  const wide = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const main = document.querySelector("main")!;
    const root = '[data-testid="sync-budget-section"]';
    return {
      page: document.documentElement.scrollWidth - limit,
      main: main.scrollWidth - main.clientWidth,
      blocks: [...document.querySelectorAll<HTMLElement>(`${root}, ${root} *:not(.sr-only)`)]
        .filter(
          (el) =>
            el.getBoundingClientRect().right > limit + 0.5 ||
            // Text that is cut off inside its own box.
            (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1),
        )
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ page: 0, main: 0, blocks: [] });
}

test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
});
test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      test("reads, survives an error and exports, from the keyboard", async ({ page }) => {
        const github = await mockGitHub(page, {
          core: { limit: 60, remaining: 3, minutes: 25 },
          search: { limit: 10, remaining: 2, minutes: 1 },
        });
        const { section, toggle } = await openSettings(page, width);
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expectNoOverflow(page);
        expect(github.calls, "opening Settings must not contact GitHub").toEqual([]);

        await toggle.focus();
        await page.keyboard.press("Enter");
        const panel = section.getByTestId("sync-budget-panel");
        await expect(panel).toHaveAttribute("data-phase", "ready");
        await expect(section.getByTestId("sync-budget-headline")).toContainText("告急");
        await expect(section.getByRole("progressbar")).toHaveCount(2);
        await expect(section.getByRole("progressbar").first()).toHaveAttribute("aria-valuenow", "95");
        await expect(section.locator('[data-action="add_token"]')).toBeVisible();
        await expectNoOverflow(page);

        github.fail = true;
        await page.keyboard.press("Tab");
        const refresh = section.getByTestId("sync-budget-refresh");
        await expect(refresh).toBeFocused();
        await page.keyboard.press("Space");
        await expect(panel).toHaveAttribute("data-phase", "error");
        await expect(refresh).toBeFocused();
        await expect(section.getByTestId("sync-budget-phase")).toContainText("無法連上 GitHub");
        await expect(section.getByRole("progressbar")).toHaveCount(2);
        await expectNoOverflow(page);

        github.fail = false;
        await page.keyboard.press("Enter");
        await expect(panel).toHaveAttribute("data-phase", "ready");

        await page.keyboard.press("Tab");
        await expect(section.getByTestId("sync-budget-copy")).toBeFocused();
        await page.keyboard.press("Tab");
        const download = page.waitForEvent("download");
        await page.keyboard.press("Enter");
        const file = await download;
        expect(file.suggestedFilename()).toMatch(/^asterism-github-budget-\d{4}-\d\d-\d\d\.md$/);
        const summary = await readFile(await file.path(), "utf8");
        expect(summary).toMatch(/^# GitHub 同步額度/);
        expect(summary).toContain("| REST API | 3 | 60 | 95% |");

        await toggle.focus();
        await page.keyboard.press("Space");
        await expect(panel).toHaveCount(0);
      });
    });
  }
}

for (const locale of LOCALES) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("every state fits the screen", async ({ page, context }) => {
      await mockGitHub(page, {
        core: { limit: 5000, remaining: 0, minutes: 59 },
        search: { limit: 30, remaining: 0, minutes: 1 },
        graphql: { limit: 5000, remaining: 1234, minutes: 59 },
      });
      const { section, toggle } = await openSettings(page, 390);
      await toggle.click();
      const panel = section.getByTestId("sync-budget-panel");
      await expect(panel).toHaveAttribute("data-phase", "ready");
      await expect(panel).toHaveAttribute("lang", locale);
      await expect(section.getByRole("progressbar")).toHaveCount(3);
      await expectNoOverflow(page);

      await context.setOffline(true);
      await expect(panel).toHaveAttribute("data-phase", "offline");
      // The figures read before stay on screen.
      await expect(section.getByRole("progressbar")).toHaveCount(3);
      await expectNoOverflow(page);
      await context.setOffline(false);
      await expect(panel).toHaveAttribute("data-phase", "ready");
    });
  });
}
