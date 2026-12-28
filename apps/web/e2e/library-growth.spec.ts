import { expect, test, type Page } from "@playwright/test";

/** The growth chart of the library, on desktop and phone, in both themes and all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const NOW = "2026-12-24T12:00:00Z";
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    return LOCAL_HOSTS.includes(new URL(url).hostname) ? route.continue() : route.abort();
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** A stand-in for the desktop shell, whose saved state adds three years of kept projects. */
async function installLibrary(page: Page): Promise<void> {
  await page.addInitScript((now) => {
    const added = Array.from({ length: 260 }, (_, i) => {
      const at = Date.parse(now) - Math.round((i * 1080) / 260 + (i % 7)) * 86_400_000;
      const recent = i < 60;
      return {
        fullName: `growth/project-${i}`,
        description: "",
        language: ["TypeScript", recent ? "Rust" : "Jupyter Notebook", "Go"][i % 3],
        stars: 1200 + i,
        topics: [recent ? "local-first" : "a-topic-with-quite-a-long-name-for-one-phone-row", "cli"],
        createdAt: "2015-01-01T00:00:00Z",
        pushedAt: now,
        archived: i % 11 === 0,
        htmlUrl: `https://github.com/growth/project-${i}`,
        decidedAt: new Date(at).toISOString(),
      };
    });
    type Doc = {
      revision: number;
      savedAt: number;
      state: { repos: object; decisions: object } & Record<string, unknown>;
    };
    const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
      desktop_bootstrap: () => ({ available: true }),
      storage_load_state: () => {
        const doc = JSON.parse(sessionStorage.getItem("e2e:state") ?? "null") as Doc | null;
        if (!doc) return null;
        const { state } = doc;
        const by = <T,>(value: (r: (typeof added)[number]) => T) =>
          Object.fromEntries(added.map((r) => [r.fullName, value(r)]));
        return {
          ...doc,
          // Newer than the copy of the web view, which would win otherwise.
          revision: doc.revision + 1,
          savedAt: doc.savedAt + 60_000,
          state: {
            ...state,
            repos: { ...state.repos, ...by((r) => r) },
            decisions: {
              ...state.decisions,
              ...by((r) => ({ repo: r.fullName, decision: "keep", decidedAt: r.decidedAt, tags: [] })),
            },
          },
        };
      },
      storage_save_state: ({ value }) => sessionStorage.setItem("e2e:state", JSON.stringify(value)),
      secret_get: () => "",
    };
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => 0,
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => commands[cmd]?.(args) ?? null,
      },
    });
  }, NOW);
}

async function openLibrary(page: Page) {
  await installLibrary(page);
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto("/");
  // The demo data is saved shortly after the first start; the next one adds the projects.
  await page.waitForFunction(() => sessionStorage.getItem("e2e:state") !== null);
  await page.reload();
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  const toggle = page.getByTestId("library-growth-toggle");
  await expect(toggle).toBeVisible();
  return { toggle, chart: page.getByTestId("library-growth-chart") };
}

/** Nothing scrolls sideways, nothing leaves the card, and no two month names touch. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("library-growth-chart").evaluate((card) => {
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    const { left, right } = card.getBoundingClientRect();
    const labels = [...card.querySelectorAll('[data-testid="library-growth-label"]')]
      .map((el) => el.getBoundingClientRect())
      .sort((a, b) => a.left - b.left);
    return {
      scroll: Math.max(...[root, main, card].map((el) => el.scrollWidth - el.clientWidth)),
      outside: [...card.querySelectorAll("*")]
        .filter((el) => el.getClientRects().length > 0 && !el.closest(".sr-only"))
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
      touching: labels.filter((box, i) => i > 0 && box.left < labels[i - 1].right + 2).length,
    };
  });
  expect(wide).toEqual({ scroll: 0, outside: [], touching: 0 });
}

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      test("the growth of the library is read from the keyboard", async ({ page, context }) => {
        test.slow();
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const { toggle, chart } = await openLibrary(page);
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(chart).toHaveCount(0);
        const row = page.locator(".library-row").first();
        const folded = (await row.boundingBox())!.y;

        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(chart).toBeVisible();
        await expectFits(page);

        // Every project of the library is part of the running total.
        const count = (await page.getByTestId("library-visible-count").innerText()).replace(/\D/g, "");
        const slider = chart.getByRole("slider");
        await expect(slider).toHaveAttribute("aria-valuetext", new RegExp(`^2026年12月.*累計專案: ${count}$`));

        await page.keyboard.press("Tab");
        await expect(chart.getByTestId("library-growth-range-6")).toBeFocused();
        for (const [key, range] of [["Enter", 6], ["Tab", 0], ["Tab", 0], ["Space", 24]] as const) {
          await page.keyboard.press(key);
          if (range === 0) continue;
          await expect(chart.locator('[aria-pressed="true"]')).toHaveAttribute(
            "data-testid",
            `library-growth-range-${range}`,
          );
          await expect(slider).toHaveAttribute("aria-valuemax", String(range));
          await expect(chart.getByTestId("library-growth-bar")).toHaveCount(range);
          await expectFits(page);
        }

        await page.keyboard.press("Tab");
        await expect(slider).toBeFocused();
        await page.keyboard.press("Home");
        await expect(slider).toHaveAttribute("aria-valuetext", /^2025年1月/);
        await expect(chart.getByTestId("library-growth-readout")).toContainText("2025年1月");
        await page.keyboard.press("ArrowRight");
        await expect(slider).toHaveAttribute("aria-valuetext", /^2025年2月/);
        const box = (await slider.boundingBox())!;
        await page.mouse.move(box.x + box.width - 16, box.y + 60);
        await expect(slider).toHaveAttribute("aria-valuetext", /^2026年12月/);

        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await expect(chart.getByRole("row")).toHaveCount(25);
        await expectFits(page);
        await chart.getByTestId("library-growth-copy").click();
        await expect(chart.getByTestId("library-growth-copy-status")).toHaveText("已複製摘要");
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toContain("## 我的清單成長時間軸");
        expect(copied).not.toContain("growth/project");

        // The chart describes the whole library, and folded it leaves no gap behind.
        const total = chart.getByTestId("library-growth-figures");
        const before = await total.innerText();
        // On a phone the language spectrum is in the filter sheet.
        if (width < 640) await page.getByTestId("library-filter-button").click();
        await page.getByTestId("library-spectrum").locator('[data-language="Rust"]').click();
        await expect(page.getByTestId("library-visible-count")).not.toContainText(count);
        expect(await total.innerText()).toBe(before);
        await page.getByTestId("library-spectrum").locator('[data-language="Rust"]').click();
        if (width < 640) {
          await page.keyboard.press("Escape");
          await expect(page.getByTestId("library-filter-sheet")).toHaveCount(0);
        }
        await toggle.click();
        await expect(chart).toHaveCount(0);
        await expect.poll(async () => (await row.boundingBox())!.y).toBe(folded);
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale, reducedMotion: "reduce" });

    test("the longest texts stay inside the screen", async ({ page }) => {
      test.slow();
      const { toggle, chart } = await openLibrary(page);
      await toggle.click();
      await expect(chart).toHaveAttribute("lang", locale);
      await chart.locator("summary").click();
      for (const range of [6, 12, 24]) {
        await chart.getByTestId(`library-growth-range-${range}`).click();
        await expect(chart.getByRole("row")).toHaveCount(range + 1);
        await expectFits(page);
      }
      // The chart stands still for everyone, so there is nothing to reduce.
      expect(
        await chart.evaluate((card) => card.querySelector("svg")!.getAnimations({ subtree: true }).length),
      ).toBe(0);
    });
  });
}
