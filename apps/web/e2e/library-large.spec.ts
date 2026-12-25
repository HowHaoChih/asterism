import { expect, test, type Page } from "@playwright/test";

/**
 * The Library with 5,000 repositories, in a real layout: the page holds a few dozen rows while the
 * list keeps its height and its place, the keyboard and an unfinished note survive long scrolls,
 * and nothing scrolls sideways. Counted, not timed. Fully offline, on a generated library.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;
const TOTAL = 5_000;
const ROW = "li.library-row";
/** The visible area, 1,000px of rows on both sides, whole groups of rows, and the rows in use. */
const MAX_ROWS = 100;
const name = (i: number) => `acme/repo-${String(i).padStart(4, "0")}`;

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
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

/** Adds 5,000 kept repositories, newest first, to what the app saved. Every seventh has a note. */
async function openLargeLibrary(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.evaluate((total) => {
    const repos: Record<string, unknown> = {};
    const decisions: Record<string, unknown> = {};
    const from = Date.UTC(2026, 11, 20);
    for (let i = 0; i < total; i += 1) {
      const repo = `acme/repo-${String(i).padStart(4, "0")}`;
      repos[repo] = {
        fullName: repo,
        description: "A repository with a description that is longer than a narrow row can show",
        language: ["TypeScript", "Rust", "Go"][i % 3],
        stars: 100 + i,
        topics: ["cli"],
        createdAt: "2024-01-01T00:00:00Z",
        pushedAt: "2026-12-01T00:00:00Z",
        archived: false,
        htmlUrl: `https://github.com/${repo}`,
      };
      const decidedAt = new Date(from - i * 60_000).toISOString();
      decisions[repo] = { repo, decision: "keep", decidedAt, ...(i % 7 === 3 && { note: "Noted" }) };
    }
    localStorage.setItem(
      "asterism_v2_state_fallback",
      JSON.stringify({
        __asterismEnvelope: 1,
        revision: 9999,
        savedAt: Date.now() + 60_000_000,
        state: {
          version: 2,
          config: { mode: "live", me: "me", tastemakers: [] },
          repos,
          decisions,
          events: [],
          userOrgs: {},
          summaries: {},
          briefs: {},
          suggestions: [],
          tasteMemory: {},
        },
      }),
    );
  }, TOTAL);
  await page.reload();
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await expect(page.locator(ROW).first()).toBeVisible();
  await expect(page.getByTestId("library-visible-count")).toContainText(String(TOTAL));
}

const main = (page: Page) => page.locator("main");
/** Scrolls and waits until the rows for the new place are there. */
const scrollBy = (page: Page, by: number) =>
  main(page).evaluate(async (element, value) => {
    element.scrollTop += value;
    for (let i = 0; i < 3; i += 1) await new Promise((done) => requestAnimationFrame(done));
  }, by);

/** The page as a reader sees it: the rows on screen with their places, and any hole between them. */
const onScreen = (page: Page) =>
  page.evaluate((selector) => {
    const list = document.querySelector(".library-list > ul")!;
    const visible = ({ top, bottom }: DOMRect) => bottom > 0 && top < window.innerHeight;
    return {
      rows: Array.from(list.querySelectorAll<HTMLElement>(selector))
        .filter((row) => visible(row.getBoundingClientRect()))
        .map((row) => ({ repo: row.dataset.repo!, top: row.getBoundingClientRect().top })),
      gaps: Array.from(list.querySelectorAll("[data-row-gap]")).filter((gap) =>
        visible(gap.getBoundingClientRect()),
      ).length,
      mounted: list.querySelectorAll(selector).length,
      sideways: [document.documentElement, document.querySelector("main")!].map(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    };
  }, ROW);

/** Goes down until row `index` is loaded; the page may never hold more than a few rows. */
async function scrollPast(page: Page, index: number): Promise<void> {
  await expect(async () => {
    await scrollBy(page, 2_500);
    const { mounted, gaps, sideways, rows } = await onScreen(page);
    expect(mounted).toBeLessThanOrEqual(MAX_ROWS);
    expect(gaps).toBe(0);
    expect(sideways).toEqual([0, 0]);
    expect(rows.at(-1)!.repo >= name(index)).toBe(true);
  }).toPass({ intervals: [0], timeout: 40_000 });
}

for (const device of [
  { label: "1440px", viewport: { width: 1440, height: 900 }, touch: false },
  { label: "390px", viewport: { width: 390, height: 844 }, touch: true },
]) {
  test.describe(device.label, () => {
    test.use({ viewport: device.viewport, hasTouch: device.touch, isMobile: device.touch });

    test("a long scroll keeps few rows and every row its place", async ({ page }) => {
      await openLargeLibrary(page);
      await scrollPast(page, 400);

      const before = await onScreen(page);
      const height = await main(page).evaluate((element) => element.scrollHeight);
      // Far enough that every one of these rows leaves the page and comes back.
      await scrollBy(page, -12_000);
      const away = await onScreen(page);
      expect(away.gaps).toBe(0);
      expect(away.rows.some(({ repo }) => before.rows.some((row) => row.repo === repo))).toBe(false);
      expect(await page.locator(`[data-repo="${before.rows[0].repo}"]`).count()).toBe(0);
      await scrollBy(page, 12_000);
      const after = await onScreen(page);
      expect(after.rows.map(({ repo }) => repo)).toEqual(before.rows.map(({ repo }) => repo));
      expect(Math.abs(after.rows[0].top - before.rows[0].top)).toBeLessThanOrEqual(1);
      expect(await main(page).evaluate((element) => element.scrollHeight)).toBe(height);

      await main(page).evaluate((element) => element.scrollTo({ top: 0 }));
      await expect(page.locator(`[data-repo="${name(0)}"]`)).toBeInViewport();
    });

    test("an unfinished note and the current row survive a long scroll", async ({ page }) => {
      await openLargeLibrary(page);
      const row = page.locator(`[data-repo="${name(2)}"]`);
      for (let i = 0; i < 2; i += 1) await page.keyboard.press("j");
      await expect(row).toHaveAttribute("data-current", "true");
      await page.keyboard.press("n");
      const field = row.locator("form input").first();
      await expect(field).toBeFocused();
      await field.fill("Half a thought");
      await scrollPast(page, 200);
      await expect(field).toHaveValue("Half a thought");
      await field.press("Escape");
      await expect(row.locator("form")).toHaveCount(0);

      // J goes on from the current row, wherever the page is.
      await scrollBy(page, 6_000);
      await expect(row).not.toBeInViewport();
      await page.keyboard.press("j");
      await expect(page.locator(`[data-repo="${name(3)}"]`)).toHaveAttribute("data-current", "true");
      await expect(page.locator(`[data-repo="${name(3)}"]`)).toBeInViewport();
      const { gaps, mounted } = await onScreen(page);
      expect(gaps).toBe(0);
      expect(mounted).toBeLessThanOrEqual(MAX_ROWS);
    });
  });
}

test("another density leaves no hole in the list", async ({ page }) => {
  await openLargeLibrary(page);
  await scrollPast(page, 300);
  await page.locator(".library-density button").last().click();
  await expect(page.locator(".library-list")).toHaveAttribute("data-density", "compact");
  for (const by of [0, -9_000, 5_000, -30_000]) {
    await scrollBy(page, by);
    const { rows, gaps, mounted } = await onScreen(page);
    expect(gaps).toBe(0);
    expect(mounted).toBeLessThanOrEqual(MAX_ROWS);
    const places = rows.map(({ repo }) => Number(repo.slice(-4)));
    expect(places).toEqual(places.map((_, i) => places[0] + i));
  }
  await expect(page.locator(`[data-repo="${name(0)}"]`)).toBeInViewport();
});

test("a search and select all reach the rows that are not in the page", async ({ page }) => {
  await openLargeLibrary(page);
  await scrollPast(page, 200);
  await page.getByRole("searchbox").fill("repo-49");
  // A new result starts at its first row.
  await expect(page.locator(ROW).first()).toHaveAttribute("data-repo", name(4_900));
  await expect(page.getByTestId("library-visible-count")).toContainText("100");
  await page.locator(".library-bar-heading input[type=checkbox]").click();
  await expect(page.locator(".library-section [role=toolbar]")).toContainText("100");
  await expect(page.locator(ROW).first()).toHaveAttribute("aria-setsize", "100");
});
