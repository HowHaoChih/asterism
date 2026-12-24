import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { bundleModule } from "./support/bundle-module";

/** The third-party notices of the demo library, on desktop and phone, in both themes, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** The demo module: a source file on the dev server, a chunk of its own in the production build. */
const DEMO_MODULE = /\/demo\/snapshot\.ts|\/assets\/snapshot-[\w-]+\.js/;
/** The demo data has no licenses, so the projects get these in turn. */
const LICENSES = ["MIT", "Apache-2.0", "GPL-3.0", "Homemade-Community-License-1.0", undefined, "BSD-3-Clause"];
let pageErrors: string[] = [];

/** The demo module with licenses in its data. Bundled once, for all tests of this file. */
let demoModule: Promise<string> | undefined;
const demoWithLicenses = () =>
  (demoModule ??= bundleModule("packages/core/src/demo/snapshot.ts", [
    {
      name: "demo-licenses",
      enforce: "pre",
      async load(id) {
        if (!/[\\/]demo[\\/]snapshot\.json$/.test(id)) return null;
        const data = JSON.parse(await readFile(id, "utf8")) as { repos: Record<string, object> };
        Object.values(data.repos).forEach((repo, index) =>
          Object.assign(repo, {
            license: LICENSES[index % LICENSES.length],
            homepage: "https://docs.example.org/start?from=github",
          }),
        );
        return JSON.stringify(data);
      },
    },
  ]));

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    return LOCAL_HOSTS.includes(new URL(url).hostname) ? route.continue() : route.abort();
  });
  const snapshot = await demoWithLicenses();
  await page.route(DEMO_MODULE, (route) =>
    route.fulfill({ contentType: "text/javascript", body: snapshot }),
  );
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** Opens the dialog from the export menu with the keyboard alone. */
async function openNotices(page: Page) {
  await page.goto("/");
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  const trigger = page.getByTestId("library-export");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const item = page.getByTestId("library-license-notices");
  await item.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("license-notice-modal");
  await expect(dialog).toBeVisible();
  return { trigger, dialog };
}

/** Neither the page nor the dialog scrolls sideways, and nothing in the dialog leaves it. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("license-notice-modal").evaluate(async (dialog) => {
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    const { left, right } = dialog.getBoundingClientRect();
    return {
      screen: left >= 0 && right <= document.documentElement.clientWidth,
      scroll: Math.max(
        ...[document.documentElement, dialog, ...dialog.querySelectorAll(".overflow-y-auto")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      outside: [...dialog.querySelectorAll("*")]
        .filter((el) => el.getClientRects().length > 0)
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ screen: true, scroll: 0, outside: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`${width}px ${theme}`, () => {
      test.use({
        viewport: { width, height: 900 },
        locale: "en",
        permissions: ["clipboard-read", "clipboard-write"],
      });

      test("the library becomes a notices file, from the keyboard", async ({ page }) => {
        test.slow();
        await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
        const { trigger, dialog } = await openNotices(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expectFits(page);

        const preview = dialog.getByTestId("license-notice-preview");
        await expect(preview).toContainText("# Third-party notices");
        await dialog.getByRole("tab", { name: "Markdown" }).focus();
        for (const [key, name, start] of [
          ["ArrowRight", "Plain text", "Third-party notices"],
          ["Home", "Markdown", "# Third-party notices"],
          ["End", "Plain text", "Third-party notices"],
          ["ArrowLeft", "Markdown", "# Third-party notices"],
        ]) {
          await page.keyboard.press(key!);
          await expect(dialog.getByRole("tab", { name: name! })).toBeFocused();
          await expect(preview).toHaveText(new RegExp(`^${start}`));
          await expectFits(page);
        }

        // The type counts add up, and each filter shows its own projects.
        const count = async (id: string) =>
          Number(/(\d+)$/.exec((await dialog.getByTestId(`license-notice-filter-${id}`).innerText()).trim())![1]);
        const total = await count("all");
        expect(total).toBeGreaterThan(3);
        expect((await count("permissive")) + (await count("copyleft")) + (await count("unknown"))).toBe(total);
        for (const id of ["permissive", "copyleft", "unknown", "all"]) {
          const button = dialog.getByTestId(`license-notice-filter-${id}`);
          await button.focus();
          await page.keyboard.press("Space");
          await expect(button).toHaveAttribute("aria-pressed", "true");
          await expect(dialog.locator('[aria-pressed="true"]')).toHaveCount(1);
          expect(await count(id)).toBeGreaterThan(0);
          for (const [license, type] of [
            ["MIT License (`MIT`)", "permissive"],
            ["GNU General Public License v3.0 (`GPL-3.0`)", "copyleft"],
            ["Reported license: `Homemade-Community-License-1.0`", "unknown"],
          ] as const) {
            if (id === "all" || id === type) await expect(preview).toContainText(license);
            else await expect(preview).not.toContainText(license);
          }
          await expectFits(page);
        }

        for (const [name, extension] of [
          ["Markdown", ".md"],
          ["Plain text", ".txt"],
        ] as const) {
          await dialog.getByRole("tab", { name }).click();
          await dialog.getByRole("button", { name: `Copy ${name}` }).click();
          await expect(dialog.getByTestId("license-notice-status")).toHaveText("Copied to the clipboard.");
          // Windows turns the line breaks of the clipboard into its own.
          const copied = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
          const saving = page.waitForEvent("download");
          await dialog.getByRole("button", { name: `Download ${extension}` }).click();
          const file = await saving;
          expect(file.suggestedFilename()).toBe(`THIRD_PARTY_NOTICES${extension}`);
          const saved = await readFile((await file.path())!, "utf8");
          expect(saved).toBe(copied);
          const links = saved.match(/https?:\/\/[^\s)]*/g)!;
          expect(links).toHaveLength(total);
          expect(saved).toContain("docs.example.org");
          expect(links.filter((link) => !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(link))).toEqual([]);
          await expectFits(page);
        }

        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("the longest texts stay inside the screen", async ({ page }) => {
      const { dialog } = await openNotices(page);
      await expect(page.locator(`div[lang="${locale}"]`).filter({ has: dialog })).toHaveCount(1);
      for (const tab of await dialog.getByRole("tab").all()) {
        await tab.click();
        for (const filter of await dialog.locator("[aria-pressed]").all()) {
          await filter.click();
          await expectFits(page);
        }
      }
    });
  });
}
