import { expect, test, type Page } from "@playwright/test";

/**
 * The weekly upgrade brief and the feed studio on the Release Radar, and the maintenance buttons
 * of the desktop app, in a real browser on wide and narrow screens in both themes.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Offline guard: any non-local request is aborted so this spec never touches the network. */
test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
});

/** A stand-in for the desktop shell, whose saved state holds a scanned radar. */
async function installDesktopShell(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const DAY = 86_400_000;
    const release = (fullName: string, tagName: string, previousTag: string, days: number, excerpt: string) => ({
      fullName,
      tagName,
      name: tagName,
      publishedAt: new Date(Date.now() - days * DAY).toISOString(),
      url: `https://github.com/${fullName}/releases/tag/${tagName}`,
      isPrerelease: false,
      previousTag,
      impact: tagName.endsWith(".0.0") ? "major" : "minor",
      isMajorVersion: tagName.endsWith(".0.0"),
      hasBreakingChanges: false,
      excerpt,
      isNewSinceLastCheck: true,
    });
    const items = [
      release("acme/safe", "v1.4.2", "v1.4.1", 1, "Fixes CVE-2026-12345 in the request parser."),
      release("acme/a-repository-with-quite-a-long-name-for-a-phone", "v3.0.0", "v2.9.0", 2, "A new major version."),
      ...Array.from({ length: 50 }, (_, i) => release(`calm/repo-${i}`, "v2.1.0", "v2.0.0", 3 + i, "feat: dark mode")),
    ];
    const lastCheckedAt = new Date().toISOString();
    const history = (...releases: Array<[tagName: string, days: number]>) =>
      releases.map(([tagName, days]) => ({ tagName, publishedAt: new Date(Date.now() - days * DAY).toISOString() }));
    const radar = {
      items,
      seen: {
        "acme/safe": {
          lastSeenTag: "v1.4.2",
          previousTag: "v1.4.1",
          checkedAt: lastCheckedAt,
          fullName: "acme/safe",
          releases: history(["v1.4.2", 1], ["v1.4.1", 31], ["v1.4.0", 61]),
        },
        "acme/a-repository-with-quite-a-long-name-for-a-phone": {
          lastSeenTag: "v3.0.0",
          previousTag: "v2.9.0",
          checkedAt: lastCheckedAt,
          releases: history(["v3.0.0", 2], ["v2.9.0", 12]),
        },
        // Saved before the radar kept a history: a tag without any date.
        "quiet/tool": { lastSeenTag: "v0.9.0", previousTag: null, checkedAt: lastCheckedAt, fullName: "Quiet/Tool" },
      },
      lastCheckedAt,
    };
    type Doc = { revision: number; savedAt: number; state: Record<string, unknown> };
    let compacted = false;
    const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
      desktop_bootstrap: () => ({ available: true }),
      storage_load_state: () => {
        const doc = JSON.parse(sessionStorage.getItem("e2e:state") ?? "null") as Doc | null;
        // Newer than the copy of the web view, which would win otherwise.
        const newer = doc && { revision: doc.revision + 1, savedAt: doc.savedAt + 60_000 };
        return doc && { ...doc, ...newer, state: { ...doc.state, releaseRadar: radar } };
      },
      storage_save_state: ({ value }) => sessionStorage.setItem("e2e:state", JSON.stringify(value)),
      secret_get: () => "",
      get_storage_health: () => ({
        stateExists: true,
        stateBytes: 1024,
        stateRevision: 1,
        hasCorruptState: false,
        backupCount: 1,
        backupTotalBytes: 1024,
        maxBackups: 5,
        cacheEntryCount: compacted ? 0 : 12,
        cacheTotalBytes: compacted ? 0 : 1_572_864,
        cacheMaxEntries: 2000,
        cacheMaxBytes: 134_217_728,
        tempFileCount: 0,
      }),
      compact_storage: ({ maxAgeDays }) => {
        compacted = true;
        return {
          maxAgeDays,
          removedCacheFiles: 12,
          removedTempFiles: 0,
          prunedBackupFiles: 0,
          freedBytes: 1_572_864,
          remainingCacheBytes: 0,
          remainingBackupCount: 1,
        };
      },
      export_diagnostics_report: () => ({ appVersion: "0.1.0", os: "windows", arch: "x86_64", recentErrors: [] }),
    };
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => 0,
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => commands[cmd]?.(args) ?? null,
      },
    });
  });
}

const nav = (page: Page, view: string) =>
  page.locator(`[data-testid="nav-${view}"]:visible, [data-testid="nav-${view}-mobile"]:visible`).first();

async function expectNoOverflow(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => document.documentElement);
  expect(scrollWidth).toBe(clientWidth);
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`radar tools and maintenance work (${width}px, ${theme})`, async ({ page, context }) => {
      test.slow();
      page.setDefaultTimeout(15_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
      await installDesktopShell(page);
      await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      // The demo data is saved shortly after the first start; the next one adds the radar.
      await page.waitForFunction(() => sessionStorage.getItem("e2e:state") !== null);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      await nav(page, "library").click();
      await page.getByRole("tab", { name: /^版本雷達/ }).click();
      await page.getByTestId("release-brief-toggle").click();
      const brief = page.getByTestId("release-cadence-brief-panel");
      await expect(brief.getByTestId("release-cadence-kpi-total")).toContainText("53");
      await expect(brief.getByTestId("release-cadence-kpi-urgent")).toContainText("1");
      await expect(brief.getByTestId("release-cadence-kpi-stale")).toContainText("1");
      const safe = brief.locator('[data-repo="acme/safe"]');
      await expect(safe.getByTestId("release-cadence-interval")).toHaveText("中位發布間隔 30 天");
      const expected = new Date(Date.now() + 29 * 86_400_000).toISOString().slice(0, 10);
      await expect(safe.getByTestId("release-cadence-next")).toHaveText(`下次預估 ${expected}`);
      await brief.getByTestId("release-cadence-copy").click();
      await expect.poll(clipboard).toContain("# 每週升級與維護風險");
      expect(await clipboard()).toContain(`| 30 | ${expected} |`);
      await expectNoOverflow(page);

      const name = brief.locator('[data-repo="acme/safe"]').getByTestId("release-cadence-repo");
      expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

      // The last release is beyond the first page of the list.
      await brief.getByTestId("release-cadence-tab-all").click();
      await expectNoOverflow(page);
      await brief.locator('[data-repo="calm/repo-49"] button').click();
      const card = page.locator('[data-testid="library-release"][data-repo="calm/repo-49"]');
      await expect(card.getByRole("button", { name: "calm/repo-49", exact: true })).toBeFocused();
      await expect(card).toBeInViewport();

      await page.getByTestId("release-feed-open").click();
      const studio = page.getByTestId("syndication-feed-modal");
      await expect(studio).toBeInViewport({ ratio: 1 });
      await expect(studio.getByTestId("syndication-feed-code")).toContainText("https://jsonfeed.org/version/1.1");
      await expectNoOverflow(page);
      for (const [tab, extension] of [["RSS 2.0", "rss.xml"], ["Atom 1.0", "atom.xml"]] as const) {
        await studio.getByRole("tab", { name: tab }).click();
        const xmlError = await studio.getByTestId("syndication-feed-code").evaluate((el) =>
          new DOMParser().parseFromString(el.textContent ?? "", "application/xml").querySelector("parsererror")?.textContent ?? null,
        );
        expect(xmlError).toBeNull();
        const download = page.waitForEvent("download");
        await studio.getByRole("button", { name: `下載 .${extension}` }).click();
        expect((await download).suggestedFilename()).toBe(`syndication-asterism.${extension}`);
      }
      await expectNoOverflow(page);
      await page.keyboard.press("Escape");
      await expect(studio).toHaveCount(0);

      await nav(page, "settings").click();
      if (width < 768) await page.getByTestId("settings-mobile-backup").click();
      await expect(page.getByTestId("storage-health-cache")).toContainText("1.5 MB");
      await page.getByTestId("storage-compact").click();
      await expect(page.getByTestId("maintenance-status")).toHaveText("已釋放 1.5 MB，清理了 12 個檔案。");
      await expect(page.getByTestId("storage-health-cache")).toContainText("0 B");
      await page.getByTestId("diagnostics-copy").click();
      await expect(page.getByTestId("maintenance-status")).toContainText("報告已移除憑證與路徑");
      expect(JSON.parse(await clipboard())).toMatchObject({ appVersion: "0.1.0", os: "windows" });
      await expectNoOverflow(page);
      expect(errors).toEqual([]);
    });
  }
}
