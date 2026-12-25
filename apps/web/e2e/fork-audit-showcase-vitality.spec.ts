import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The fork audit, the HTML showcase and the vitality card, in both themes, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LONG = "an-owner-with-quite-a-long-name/a-repository-with-an-even-longer-name-for-a-phone";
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

/** A stand-in for the desktop shell, whose saved state holds a few duplicates. */
async function installDesktopShell(page: Page): Promise<void> {
  await page.addInitScript((long) => {
    // The sandboxed preview has no storage, and needs none.
    if (window !== window.top) return;
    const repo = (fullName: string, patch: object = {}) => ({
      fullName,
      description: "A small tool that does one thing",
      language: "TypeScript",
      stars: 1200,
      topics: ["cli", "terminal", "tool"],
      createdAt: "2019-01-01T00:00:00Z",
      pushedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      archived: false,
      htmlUrl: `https://github.com/${fullName}`,
      license: "MIT",
      forks: 300,
      openIssues: 12,
      homepage: "",
      isFork: false,
      ...patch,
    });
    const added = [
      repo(long),
      repo("acme/fork", { stars: 2, isFork: true, parentFullName: long }),
      repo("old/parser", { archived: true }),
      repo("new/parser"),
      repo("site/one", { homepage: "https://tool.example/docs" }),
      repo("site/two", { homepage: "https://tool.example/docs/", stars: 5 }),
    ];
    const decidedAt = new Date().toISOString();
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
              ...by((r) => ({ repo: r.fullName, decision: "keep", decidedAt })),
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
  }, LONG);
}

/** Neither the page nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page, testId: string) {
  await settle(page);
  const wide = await page.evaluate((id) => {
    const root = document.documentElement;
    const dialog = document.querySelector(`[data-testid="${id}"]`)!;
    return {
      page: root.scrollWidth - root.clientWidth,
      // Text that spills out of its box widens the scrolling part of the dialog.
      dialog: Math.max(
        ...[dialog, ...dialog.querySelectorAll(".overflow-y-auto")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      blocks: [...dialog.querySelectorAll("button, p, li, section, input, iframe, pre")]
        .filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return left < -0.5 || right > root.clientWidth + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  }, testId);
  expect(wide, testId).toEqual({ page: 0, dialog: 0, blocks: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`audit, showcase and vitality work in a ${width}px ${theme} window`, async ({ page, context }) => {
      test.slow();
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
      await installDesktopShell(page);
      await page.addInitScript((value) => {
        if (window === window.top) localStorage.setItem("asterism_theme", value);
      }, theme);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      // The demo data is saved shortly after the first start; the next one adds the duplicates.
      await page.waitForFunction(() => sessionStorage.getItem("e2e:state") !== null);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.getByTestId(width < 640 ? "nav-library-mobile" : "nav-library").click();

      // The audit: every kind, skipping, and the question before a removal.
      await page.getByTestId("library-organize").click();
      await page.getByTestId("library-cleanup").click();
      const studio = page.getByTestId("library-cleanup-dialog");
      await studio.getByRole("tab", { name: "重複與 Fork 稽核" }).click();
      const findings = studio.getByTestId("fork-duplicate-finding");
      await expect(findings).toHaveCount(3);
      await expectFits(page, "library-cleanup-dialog");
      await studio.getByTestId("fork-duplicate-copy").click();
      await expect.poll(clipboard).toContain("[acme/fork](https://github.com/acme/fork)");
      await findings.last().getByTestId("fork-duplicate-dismiss").click();
      await expect(findings).toHaveCount(2);
      await findings.first().getByTestId("fork-duplicate-retire-action").click();
      const question = studio.getByRole("alertdialog");
      await expect(question).toBeInViewport();
      await expect(question).toContainText("acme/fork");
      await expectFits(page, "library-cleanup-dialog");
      await question.getByRole("button", { name: "確定移除" }).click();
      await expect(findings).toHaveCount(1);
      await expect(studio.getByTestId("cleanup-status")).toBeFocused();

      // A finding leads to the drawer, where the grade is folded at first.
      await findings.first().getByTestId("fork-duplicate-retire").click();
      const drawer = page.getByTestId("triage-drawer");
      await expect(drawer).toHaveAttribute("data-repo", "old/parser");
      const card = drawer.getByTestId("repo-vitality-card");
      await card.scrollIntoViewIfNeeded();
      await expect(card.getByTestId("vitality-grade")).toHaveText(/^[DF]$/);
      await expect(card.getByTestId("vitality-details")).toBeHidden();
      expect((await card.boundingBox())!.height).toBeLessThan(170);
      await expectFits(page, "triage-drawer");
      await card.getByTestId("vitality-toggle").click();
      await expect(card.getByTestId("vitality-red-flags")).toContainText("專案已封存");
      await expectFits(page, "triage-drawer");
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);

      // The showcase: rendered in the sandbox, shown as source and downloaded.
      await page.getByTestId("library-export").click();
      await page.getByTestId("library-showcase-html").click();
      const showcase = page.getByTestId("showcase-html-dialog");
      const preview = showcase.frameLocator("iframe");
      await expect(preview.getByRole("heading", { level: 1 })).toHaveText("我的策展合集");
      await expect(preview.getByRole("link", { name: LONG })).toBeAttached();
      expect(
        await preview.locator("html").evaluate((el) => el.scrollWidth - el.clientWidth),
        "the exported page",
      ).toBe(0);
      await expectFits(page, "showcase-html-dialog");
      const download = page.waitForEvent("download");
      await showcase.getByRole("button", { name: "下載 .html" }).click();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/\.html$/);
      const html = await readFile(await file.path(), "utf8");
      expect(html).toContain(`https://github.com/${LONG}`);
      expect(html).not.toContain("<script");
      await showcase.getByTestId("showcase-tab-source").click();
      await expect(showcase.getByTestId("showcase-html-code")).toHaveText(html);
      await expectFits(page, "showcase-html-dialog");
    });
  }
}
