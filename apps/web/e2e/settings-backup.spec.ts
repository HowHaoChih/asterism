import { expect, test, type Page } from "@playwright/test";
import { checkPhoneSettingsCopy, checkPhoneSettingsTargets } from "./settings-phone-checks";

/**
 * Settings → Local snapshots in a real browser: the web notice, and the whole snapshot and restore
 * flow against a stand-in for the desktop shell that keeps its "files" across the reload.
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

async function installDesktopShell(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Doc = { revision: number; savedAt: number; state: Record<string, unknown> };
    type Disk = { state: Doc | null; backups: Array<{ id: string; createdUnixMs: number; doc: Doc }> };
    const read = (): Disk =>
      JSON.parse(sessionStorage.getItem("e2e:disk") ?? '{"state":null,"backups":[]}') as Disk;
    const write = (disk: Disk) => sessionStorage.setItem("e2e:disk", JSON.stringify(disk));
    const entry = ({ id, createdUnixMs, doc }: Disk["backups"][number]) => ({
      id,
      createdUnixMs,
      sizeBytes: JSON.stringify(doc).length,
    });
    const snapshot = (disk: Disk) => {
      if (!disk.state) throw "backup_no_state: there is no saved state to back up";
      const createdUnixMs = Math.max(Date.now(), (disk.backups[0]?.createdUnixMs ?? 0) + 1);
      disk.backups.unshift({ id: `state-backup-${createdUnixMs}.json`, createdUnixMs, doc: disk.state });
      disk.backups.length = Math.min(disk.backups.length, 5);
      return entry(disk.backups[0]!);
    };
    const find = (disk: Disk, id: unknown) => {
      const found = disk.backups.find((backup) => backup.id === id);
      if (!found) throw "backup_not_found: backup not found";
      return found.doc;
    };
    const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
      desktop_bootstrap: () => ({ available: true }),
      storage_load_state: () => read().state,
      storage_save_state: ({ value }) => write({ ...read(), state: value as Doc }),
      storage_get_cache: () => null,
      storage_set_cache: () => null,
      secret_get: () => "",
      list_state_backups: () => read().backups.map(entry),
      read_state_backup: ({ id }) => find(read(), id),
      create_state_backup: () => {
        const disk = read();
        const created = snapshot(disk);
        write(disk);
        return created;
      },
      restore_state_backup: ({ id }) => {
        const disk = read();
        const doc = find(disk, id);
        const revision = (disk.state?.revision ?? 0) + 1;
        const undo = snapshot(disk);
        disk.state = { ...doc, revision, savedAt: Date.now() + 1 };
        write(disk);
        return { undo, revision };
      },
      get_storage_health: () => {
        const { state, backups } = read();
        return {
          stateExists: state !== null,
          stateBytes: JSON.stringify(state).length,
          stateRevision: state?.revision ?? null,
          hasCorruptState: false,
          backupCount: backups.length,
          backupTotalBytes: JSON.stringify(backups).length,
          maxBackups: 5,
          cacheEntryCount: 0,
          cacheTotalBytes: 0,
          cacheMaxEntries: 2000,
          cacheMaxBytes: 134_217_728,
          tempFileCount: 0,
        };
      },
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

async function openSettings(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('[data-testid="nav-settings"]:visible, [data-testid="nav-settings-mobile"]:visible').first().click();
  if (page.viewportSize()!.width < 768) await page.getByTestId("settings-mobile-backup").click();
  await expect(page.locator("#settings-section-backup")).toBeVisible();
}

async function expectNoOverflow(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => document.documentElement);
  expect(scrollWidth).toBe(clientWidth);
}

for (const width of [1440, 390]) {
  test(`the web app points to the JSON export (${width}px)`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 900 });
    await openSettings(page);
    await expect(page.getByTestId("backup-web")).toBeVisible();
    await expect(page.getByTestId("backup-create")).toHaveCount(0);
    // Both load late, above the target. Landing during the smooth scroll, they would push it away.
    if (width >= 768) {
      await expect(page.locator('[data-testid^="accent-swatch-"]').first()).toBeVisible();
      await expect(page.getByText("Local Bridge 已連線")).toBeVisible();
    }
    const link = page.getByTestId("backup-go-to-data");
    await link.click();
    if (width < 768) await expect(page.getByTestId("settings-data-backup")).toBeFocused();
    else await expect(page.locator("#settings-section-data")).toBeFocused();
    await expect(page.getByTestId("settings-data-backup")).toBeInViewport();
    if (width < 768) {
      await page.goBack();
      await expect(link).toBeFocused();
      await page.goBack();
      await expect(page.getByTestId("settings-mobile-backup")).toBeFocused();
    }
    await expectNoOverflow(page);
    expect(errors).toEqual([]);
  });

  test(`the desktop app restores a snapshot after a preview (${width}px)`, async ({ page }) => {
    await installDesktopShell(page);
    await page.setViewportSize({ width, height: 900 });
    await openSettings(page);

    // The demo data is saved shortly after the first start.
    await expect(async () => {
      await page.getByTestId("backup-create").click();
      await expect(page.getByTestId("backup-status")).toHaveText("已建立快照。", { timeout: 1000 });
    }).toPass();
    await expect(page.getByTestId("storage-health-snapshots")).toContainText("1 / 5");
    await expectNoOverflow(page);

    // Change the saved data, as if ten repositories and more had been added since.
    await page.evaluate(() => {
      const disk = JSON.parse(sessionStorage.getItem("e2e:disk")!);
      const [first] = Object.values(disk.state.state.repos) as Array<Record<string, unknown>>;
      for (let i = 0; i < 12; i++) {
        disk.state.state.repos[`later/repo-${i}`] = { ...first, fullName: `later/repo-${i}` };
      }
      disk.state.revision += 1;
      disk.state.savedAt = Date.now() + 1;
      sessionStorage.setItem("e2e:disk", JSON.stringify(disk));
    });
    await openSettings(page);

    await page.getByTestId("backup-manage").click();
    const dialog = page.getByTestId("backup-restore-dialog");
    await dialog.getByRole("radio").first().check();
    await expect(page.getByTestId("backup-restore-preview")).toHaveAttribute("data-risk", "destructive");
    await expect(page.getByTestId("backup-restore-diff-stars")).toContainText("移除 12");
    await expectNoOverflow(page);

    const submit = page.getByTestId("backup-restore-submit");
    await expect(submit).toBeDisabled();
    await page.getByTestId("backup-restore-confirm").check();
    await submit.click();

    await expect(page.getByText("已還原快照。還原前的資料也保留為一份快照。")).toBeVisible();
    const disk = await page.evaluate(() => JSON.parse(sessionStorage.getItem("e2e:disk")!));
    expect(Object.keys(disk.state.state.repos).filter((name) => name.startsWith("later/"))).toEqual([]);
    expect(disk.backups).toHaveLength(2);
  });
}


for (const width of [390, 412]) {
  for (const theme of ["light", "dark"]) {
    test(`settings pages fit ${width}px in ${theme} at large text size`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript((theme) => {
        localStorage.setItem("asterism_theme", theme);
        localStorage.setItem("asterism:appearance-preferences", JSON.stringify({ fontScale: "large" }));
      }, theme);
      await page.goto("/");
      await page.getByTestId("nav-settings-mobile").click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
      const root = page.getByTestId("settings-mobile-root");
      const rows = root.getByRole("button");
      await expect(rows).toHaveCount(7);
      await expect(rows.nth(0)).toHaveAttribute("data-testid", "settings-mobile-github");
      await expect(rows.nth(1)).toHaveAttribute("data-testid", "settings-mobile-gist");
      for (const row of await rows.all()) {
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(52);
        await expect(row.locator(".settings-phone-status")).not.toBeEmpty();
      }
      await expect(page.locator(".settings-anchor:visible")).toHaveCount(0);
      await expectNoOverflow(page);

      await page.getByTestId("settings-mobile-general").click();
      await expect(page.getByTestId("settings-language")).toBeVisible();
      await expect(page.locator("#settings-phone-theme")).toHaveValue(theme);
      await page.locator("#settings-phone-theme").selectOption(theme === "light" ? "dark" : "light");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme === "light" ? "dark" : "light");
      await expect(page.getByTestId("appearance-studio")).toBeVisible();
      await expect(page.locator(".settings-anchor:visible")).toHaveCount(1);
      await page.getByTestId("settings-mobile-back").click();
      await expect(page.getByTestId("settings-mobile-general")).toBeFocused();

      const finder = page.getByTestId("settings-finder-input");
      await finder.fill("GitHub");
      const results = page.getByRole("listbox");
      await expect(results).toBeVisible();
      await results.getByRole("option").first().click({ timeout: 10000 });
      await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("[data-setting]")))).toBe(true);
      await expect(page.locator(".settings-anchor:visible")).toHaveCount(1);
      await expectNoOverflow(page);
    });
  }
}

for (const width of [1440, 2560]) {
  test(`desktop index and unified Gist entry work at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.getByTestId("nav-settings").click();
    await expect(page.getByTestId("settings-nav").getByRole("link")).toHaveCount(7);
    await page.getByTestId("settings-nav-gist").click();
    await expect(page.locator("#settings-section-gist")).toBeFocused();
    await expect(page.locator("#settings-section-gist").getByTestId("gist-studio-open")).toBeVisible();
    await expect(page.getByTestId("gist-studio-open")).toHaveCount(1);
    await expect(page.getByTestId("gist-id-input")).toHaveCount(0);
    await expectNoOverflow(page);
  });
}

test("a legacy Gist link opens Sync and returns to the settings root", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#settings-gist-id");
  await expect(page.getByTestId("gist-studio-open")).toBeVisible();
  await expect(page.locator(".settings-anchor:visible")).toHaveCount(1);
  await expect(page.locator("#settings-section-gist")).toBeFocused();
  await page.getByTestId("settings-mobile-back").click();
  await expect(page.getByTestId("settings-mobile-root")).toBeVisible();
});


test("settings Back restores the previous page scroll and the search trigger", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto("/");
  await page.getByTestId("nav-settings-mobile").click();
  const data = page.getByTestId("settings-mobile-data");
  await data.click();
  const main = page.locator("main");
  await expect.poll(() => main.evaluate((el) => {
    el.scrollTop = 150;
    return el.scrollTop;
  })).toBe(150);
  const finder = page.getByTestId("settings-finder-input");
  await finder.fill("GitHub");
  await expect(page.getByRole("listbox").getByRole("option").first()).toBeVisible();
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(150);
  await finder.press("Enter");
  await expect(page.locator('.settings-anchor[data-section="data"]')).not.toBeVisible();
  await page.goBack();
  await expect(finder).toBeFocused();
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(150);
  await page.getByTestId("settings-mobile-back").click();
  await expect(data).toBeFocused();
});


test("a settings fragment opens its field from another view", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.evaluate(() => { window.location.hash = "settings-language-select"; });
  await expect(page.getByTestId("settings-language")).toBeFocused();
  await expect(page.locator(".settings-anchor:visible")).toHaveCount(1);
});

test.describe("phone settings touch targets", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

  test("every section exposes measurable, unobstructed touch targets", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("nav-settings-mobile").click();
    await checkPhoneSettingsTargets(page);
  });
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`phone settings copy (${locale})`, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce", locale });

    test("has visible, unclipped text and a stable keyboard outline", async ({ page }) => {
      await page.goto("/");
      await page.getByTestId("nav-settings-mobile").click();
      await checkPhoneSettingsCopy(page);
    });
  });
}
