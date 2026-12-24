import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The SBOM studio, from the drawer to the file, on desktop and phone, in both themes, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** No hyphen or dot, so nothing but the style sheet lets the browser break the line. */
const LONG = "d".repeat(140);

/** Opens the matcher from the drawer of the first library project and hands it a manifest. */
async function analyze(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  const row = page.locator(".library-row").first();
  const tracked = (await row.getAttribute("data-repo"))!;
  await row.locator(".library-row-name").click();
  const section = page.getByTestId("triage-drawer").getByTestId("stack-manifest-section");
  await section.scrollIntoViewIfNeeded();
  await section.getByTestId("stack-manifest-toggle").click();
  await section.getByTestId("stack-manifest-pick").click();
  const matcher = page.getByTestId("stack-manifest-modal");
  await matcher.getByTestId("stack-manifest-file").setInputFiles({
    name: "go.mod",
    mimeType: "text/plain",
    buffer: Buffer.from(
      `module example.com/demo\n\nrequire (\n  github.com/${tracked} v1.2.3\n  example.com/${LONG} v0.1.0\n)\n`,
    ),
  });
  const open = matcher.getByTestId("stack-manifest-export-sbom");
  await expect(open).toBeVisible();
  return { matcher, open, tracked, studio: page.getByTestId("sbom-studio-modal") };
}

/** Neither the page nor the dialog scrolls sideways, and nothing in the dialog leaves it. */
async function expectFits(page: Page, testId: string) {
  const wide = await page.getByTestId(testId).evaluate(async (dialog) => {
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    const { left, right } = dialog.getBoundingClientRect();
    const all = [...dialog.querySelectorAll("*")].filter((el) => el.getClientRects().length > 0);
    return {
      screen: left >= 0 && right <= document.documentElement.clientWidth,
      scroll: Math.max(
        ...[document.documentElement, dialog, ...dialog.querySelectorAll(".overflow-y-auto")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      outside: all
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide, testId).toEqual({ screen: true, scroll: 0, outside: [] });
}

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({
        viewport: { width, height: 900 },
        colorScheme,
        permissions: ["clipboard-read", "clipboard-write"],
      });

      test("a manifest becomes a bill of materials, from the keyboard", async ({ page }) => {
        const { matcher, open, studio, tracked } = await analyze(page);
        await expectFits(page, "stack-manifest-modal");
        const requests: string[] = [];
        page.on("request", (request) => {
          // The dev server may still load the code of the studio.
          if (!LOCAL_HOSTS.includes(new URL(request.url()).hostname)) requests.push(request.url());
        });
        await open.focus();
        await page.keyboard.press("Enter");
        await expect(studio).toBeVisible();
        await expect(studio.getByTestId("sbom-studio-intro")).toContainText("example.com/demo");
        await expectFits(page, "sbom-studio-modal");

        const preview = studio.getByTestId("sbom-studio-preview");
        await expect(preview).toContainText('"specVersion": "1.5"');
        await expect(preview).toContainText(`pkg:golang/github.com/${tracked.toLowerCase()}@v1.2.3`);
        await studio.getByRole("tab", { name: "CycloneDX" }).focus();
        for (const [key, name, start] of [
          ["ArrowRight", "SPDX", "SPDXVersion: SPDX-2.3"],
          ["End", "Markdown", "# "],
          ["Home", "CycloneDX", "{"],
          ["ArrowLeft", "Markdown", "# "],
        ]) {
          await page.keyboard.press(key!);
          await expect(studio.getByRole("tab", { name: name! })).toBeFocused();
          await expect(preview).toHaveText(new RegExp(`^${start}`));
          await expectFits(page, "sbom-studio-modal");
        }

        await studio.getByTestId("sbom-studio-copy").click();
        await expect(studio.getByTestId("sbom-studio-status")).not.toBeEmpty();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toContain(`https://github.com/${tracked}`);

        await studio.getByRole("tab", { name: "CycloneDX" }).click();
        const saving = page.waitForEvent("download");
        await studio.getByTestId("sbom-studio-download").click();
        const file = await saving;
        expect(file.suggestedFilename()).toBe("sbom-example-com-demo.cdx.json");
        const bom = JSON.parse(await readFile((await file.path())!, "utf8"));
        expect(bom).toMatchObject({ bomFormat: "CycloneDX", specVersion: "1.5", version: 1 });
        expect(bom.components).toHaveLength(2);
        expect(requests).toEqual([]);

        await page.keyboard.press("Escape");
        await expect(studio).toHaveCount(0);
        await expect(matcher).toBeVisible();
        await expect(open).toBeFocused();
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("the longest texts stay inside the screen", async ({ page }) => {
      const { open, studio } = await analyze(page);
      await expectFits(page, "stack-manifest-modal");
      await open.click();
      await expect(page.locator(`div[lang="${locale}"]`).filter({ has: studio })).toHaveCount(1);
      for (const name of ["CycloneDX", "SPDX", "Markdown"]) {
        await studio.getByRole("tab", { name }).click();
        await expectFits(page, "sbom-studio-modal");
      }
    });
  });
}
