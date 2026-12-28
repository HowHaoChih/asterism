import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/** The release notes in the drawer: desktop and phone, both themes, all languages. GitHub is made up. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const REPO = "acme/engine";
const NOW = "2026-12-24T04:00:00Z";
const LONG = "averylongwordwithoutanyspaces".repeat(8);

const release = (tag: string, day: string, body: string, name = tag) => ({
  tag_name: tag,
  name,
  body,
  published_at: `${day}T08:00:00Z`,
  prerelease: tag.includes("-"),
  draft: false,
  html_url: `https://github.com/${REPO}/releases/tag/${encodeURIComponent(tag)}`,
  author: { login: "octo" },
});
const RELEASES = [
  release("v3.0.0-rc.1", "2026-12-20", "- Try it"),
  release(
    "v2.0.0",
    "2026-12-10",
    `## Security\n- Fix CVE-2026-1000 in \`${LONG}\`\n\n## Breaking changes\n- **Client:** \`send()\` returns a promise\n\n## Migration guide\nCall \`await send()\`.\n\n\`\`\`ts\nawait send("${LONG}");\n\`\`\`\n\n<img src=x onerror="document.title='owned'"> [more](javascript:alert(1))\n\n| Old | New |\n|---|---|\n| a | ${LONG} |`,
    `The winter release ${LONG}`,
  ),
  release(`@acme/${"x".repeat(120)}@1.9.0`, "2026-12-01", "Deprecate the old loader"),
  ...Array.from({ length: 6 }, (_, i) => release(`v1.${8 - i}.0`, `2026-11-${20 - i}`, "- Small things\n- And more")),
];
const CHANGELOG = "# Changelog\n\n## [1.1.0] - 2026-12-01\n### Security\n- Fix XSS\n\n## 1.0.0\n- First";

/** `releases` answers the one request the section may send; without it there is no connection. */
async function openSection(page: Page, uiLanguage: string, releases?: () => { status: number; body: unknown }) {
  const proxied: Array<{ url: string; method: string }> = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") {
      return route.fulfill({ json: releases ? { available: true, hasGithubToken: true } : { available: false } });
    }
    if (pathname === "/api/local/proxy" && releases) {
      const sent = route.request().postDataJSON() as (typeof proxied)[number];
      if (!sent.url.includes("/releases?")) return route.fulfill({ json: { status: 500, headers: {}, text: "" } });
      proxied.push(sent);
      const { status, body } = releases();
      return route.fulfill({ json: { status, headers: {}, text: JSON.stringify(body) } });
    }
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
  const repo = {
    fullName: REPO,
    description: "An engine",
    language: "Rust",
    stars: 900,
    topics: ["cli"],
    createdAt: "2024-01-01T00:00:00Z",
    pushedAt: "2026-12-20T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${REPO}`,
  };
  const state = {
    demoSeed: false,
    config: { mode: "live", me: "reader", uiLanguage, tastemakers: [] },
    repos: { [REPO]: repo },
    events: [],
    decisions: { [REPO]: { repo: REPO, decision: "keep", decidedAt: "2026-12-01T00:00:00Z" } },
  };
  await page.addInitScript((json) => localStorage.setItem("asterism_v2_state_fallback", json), JSON.stringify(state));
  await page.clock.setFixedTime(NOW);
  await page.goto("/");
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await page.locator(`.library-row[data-repo="${REPO}"] .library-row-name`).click();
  const section = page.getByTestId("triage-drawer").getByTestId("release-notes-section");
  await section.scrollIntoViewIfNeeded();
  return { section, toggle: section.getByTestId("release-notes-toggle"), proxied };
}

/** Neither the page nor the drawer scrolls sideways, and nothing in the section leaves it. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("release-notes-section").evaluate(async (section) => {
    const drawer = document.querySelector('[data-testid="triage-drawer"]')!;
    await Promise.all(drawer.getAnimations().map((animation) => animation.finished));
    const { left, right } = section.getBoundingClientRect();
    return {
      scroll: Math.max(
        ...[document.documentElement, drawer, section, ...section.querySelectorAll("pre, ol")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      outside: [...section.querySelectorAll("*:not(.sr-only)")]
        .filter((el) => {
          if (el.getClientRects().length === 0) return false; // hidden while folded
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ scroll: 0, outside: [] });
}

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      test("releases load on request, are read from the keyboard and exported", async ({ page }) => {
        const pageErrors: string[] = [];
        page.on("pageerror", (error) => pageErrors.push(String(error)));
        const { section, toggle, proxied } = await openSection(page, "en", () => ({ status: 200, body: RELEASES }));
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expectFits(page);
        expect(proxied).toEqual([]);

        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(section.locator("[data-release]")).toHaveCount(5);
        expect(proxied.map(({ url, method }) => [method, url])).toEqual([
          ["GET", `https://api.github.com/repos/${REPO}/releases?per_page=20`],
        ]);
        await expect(section.getByTestId("release-notes-status")).toHaveText(
          /^9 releases · Security 1 · Breaking 1 · Migration 1 · Deprecation 1 · .* · latest 3 days ago$/,
        );
        await expectFits(page);

        await page.keyboard.press("Tab");
        const attention = section.getByTestId("release-notes-attention");
        await expect(attention).toBeFocused();
        await page.keyboard.press("Space");
        await expect(section.locator("[data-release]")).toHaveCount(2);
        await page.keyboard.press("Tab");
        const link = section.getByRole("link", { name: "Open v2.0.0 on GitHub" });
        await expect(link).toBeFocused();
        await expect(link).toHaveAttribute("href", `https://github.com/${REPO}/releases/tag/v2.0.0`);
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await expect(section.getByRole("heading", { name: "Migration guide" })).toBeVisible();
        await expect(section.locator("img, script")).toHaveCount(0);
        expect(await section.locator("a").evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).origin))).toEqual(
          ["https://github.com", "https://github.com"],
        );
        await expectFits(page);

        const downloading = page.waitForEvent("download");
        await section.getByTestId("release-notes-download").press("Enter");
        const download = await downloading;
        expect(download.suggestedFilename()).toBe("release-notes-acme-engine.md");
        const markdown = readFileSync(await download.path(), "utf8");
        expect(markdown).toContain(`## [v2.0.0](https://github.com/${REPO}/releases/tag/v2.0.0)`);
        expect(markdown).toContain("- **Breaking:** Client: send() returns a promise");
        await expect(section.getByTestId("release-notes-message")).toContainText("Downloaded");

        await attention.press("Space");
        await section.getByTestId("release-notes-more").press("Enter");
        await expect(section.locator("[data-release]")).toHaveCount(9);
        await expect(section.locator("[data-release]").nth(5)).toBeFocused();
        await expectFits(page);
        expect(await page.title()).not.toBe("owned");
        expect(pageErrors).toEqual([]);
      });
    });
  }
}

test("a failure is explained and can be tried again", async ({ page }) => {
  let status = 404;
  const { section, toggle } = await openSection(page, "en", () => ({ status, body: status === 200 ? [] : {} }));
  await toggle.click();
  await expect(section.getByTestId("release-notes-notice")).toContainText("GitHub has no such project");
  status = 200;
  await section.getByTestId("release-notes-load").click();
  await expect(section.getByTestId("release-notes-empty")).toBeVisible();
  await expect(section.getByTestId("release-notes-load")).toBeFocused();
});

test("a file that is read while the keyboard moves on in the form gives the focus to the results", async ({ page }) => {
  const { section, toggle } = await openSection(page, "en");
  await toggle.press("Enter");
  await section.getByTestId("release-notes-paste-toggle").press("Enter");
  const read = section.getByTestId("release-notes-read");
  const file = section.getByTestId("release-notes-file");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(file).toBeFocused();
  // Holds the read back until the keyboard has moved.
  await page.evaluate(() => {
    File.prototype.text = () => new Promise((done) => Object.assign(window, { finishRead: done }));
  });
  await file.setInputFiles({ name: "CHANGELOG.md", mimeType: "text/markdown", buffer: Buffer.from("x") });
  await page.keyboard.press("Shift+Tab");
  await expect(read).toBeFocused();
  await page.evaluate((text) => (window as unknown as { finishRead: (value: string) => void }).finishRead(text), CHANGELOG);
  await expect(section.locator("[data-release]")).toHaveCount(2);
  await expect(read).toHaveCount(0);
  await expect(section.getByTestId("release-notes-results")).toBeFocused();
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale, hasTouch: true, isMobile: true });

    test("without a connection a pasted changelog is read, and everything is easy to tap", async ({ page }) => {
      const { section, toggle } = await openSection(page, locale);
      await expect(section).toHaveAttribute("lang", locale);
      expect((await section.getByRole("heading").first().boundingBox())!.width).toBeGreaterThan(140);
      await toggle.tap();
      await expect(section.getByTestId("release-notes-load")).toHaveCount(0);
      await expect(section.getByTestId("release-notes-notice")).not.toBeEmpty();
      await section.getByTestId("release-notes-paste-toggle").tap();
      await section.getByTestId("release-notes-read").tap();
      await expect(section.getByRole("alert")).toBeVisible();
      await expectFits(page);
      await section.getByTestId("release-notes-text").fill(CHANGELOG);
      const targets = section.locator('[id$="-panel"] :is(button, a, label[for$="-file"], label:has(input))');
      const expectTappable = async () => {
        for (const target of await targets.all()) {
          // The browser may report 43.9999 for a box of 44 px.
          expect(Math.round((await target.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
        }
      };
      await expectTappable();
      await section.getByTestId("release-notes-read").tap();
      await expect(section.locator("[data-release]")).toHaveCount(2);
      await expect(section.getByTestId("release-notes-results")).toBeFocused();
      await expect(section.locator('[data-release="1.1.0"] [data-signal="security"]').first()).toBeVisible();
      await expectTappable();
      await expectFits(page);
    });
  });
}
