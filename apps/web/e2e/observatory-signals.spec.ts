import { expect, test, type Page } from "@playwright/test";

/** The observatory panels on the demo snapshot: no sideways overflow in either theme, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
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

async function expectNoOverflow(page: Page, where: string) {
  const wide = await page.evaluate(() => {
    const lab = document.querySelector('[data-testid="observatory-signals"]')!;
    const main = lab.closest("main")!;
    const limit = document.documentElement.clientWidth;
    return {
      page: document.documentElement.scrollWidth - limit,
      main: main.scrollWidth - main.clientWidth,
      blocks: [...lab.querySelectorAll("section, ul, [role=tabpanel]")]
        .filter((el) => el.getBoundingClientRect().right > limit + 0.5)
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide, where).toEqual({ page: 0, main: 0, blocks: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`panels fit a ${width}px ${theme} window`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.getByTestId(width < 640 ? "nav-people-mobile" : "nav-people").click();
      await page.getByRole("tab", { name: /^品味畫像/ }).click();
      await page.getByTestId("observatory-signals-toggle").click();

      await expect(page.getByTestId("topic-galaxy-chart")).toBeVisible();
      await expectNoOverflow(page, "galaxy");
      await page.getByTestId("topic-galaxy").locator("[data-topic]").first().click();
      await page.getByTestId("topic-galaxy-filter").click();
      await expect(page.getByTestId("observatory-focus")).toBeInViewport();
      await expectNoOverflow(page, "galaxy with a topic");

      await page.getByRole("tab", { name: "策展人訊號與同溫層" }).click();
      await expect(page.getByTestId("curator-row").first()).toBeVisible();
      await expectNoOverflow(page, "signals");
      await page.getByTestId("tab-echo").click();
      await expectNoOverflow(page, "echo chambers");

      await page.getByRole("tab", { name: "收藏里程碑", exact: true }).click();
      await expect(page.getByTestId("curation-milestones-card")).toBeVisible();
      await expectNoOverflow(page, "milestones");
    });
  }
}
