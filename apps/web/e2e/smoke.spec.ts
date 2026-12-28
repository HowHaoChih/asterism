import { expect, test, type Page } from "@playwright/test";

/**
 * end-to-end smoke scenarios for apps/web.
 *
 * Hard rules for this suite:
 * - Never talk to the real GitHub API. Every non-localhost request is blocked
 *   and recorded, and the suite asserts that no such request was attempted.
 *   Public avatar images are blocked as well, but do not count as a violation.
 * - Only demo data is used (the app boots into the demo snapshot).
 * - No real bug fixes belong here: failures are reported, not patched.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

interface Tracker {
  blockedExternal: string[];
  pageErrors: string[];
}

async function guardNetwork(page: Page): Promise<Tracker> {
  const tracker: Tracker = { blockedExternal: [], pageErrors: [] };

  page.on("pageerror", (err) => tracker.pageErrors.push(String(err)));

  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const host = new URL(url).hostname;
    if (LOCAL_HOSTS.includes(host)) return route.continue();
    if (route.request().method() === "GET" && AVATAR_URL.test(url)) return route.abort();
    tracker.blockedExternal.push(url);
    return route.abort();
  });

  return tracker;
}

async function openApp(page: Page): Promise<Tracker> {
  const tracker = await guardNetwork(page);
  await page.goto("/");
  await expect(page.getByTestId("nav-explore")).toBeVisible();
  // Demo snapshot hydration (IndexedDB) must produce at least one Explore row.
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  return tracker;
}

async function readPersistedState(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("asterism_v2", 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const raw = await new Promise<
        | {
            state?: Record<string, unknown>;
            storageFormat?: string;
            sections?: string[];
          }
        | undefined
      >((resolve, reject) => {
        const tx = db.transaction("state", "readonly");
        const get = tx.objectStore("state").get("primary");
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      if (!raw) return null;
      if (raw.storageFormat === "sliced-v1" && Array.isArray(raw.sections)) {
        return await new Promise<Record<string, unknown>>((resolve, reject) => {
          const tx = db.transaction("state", "readonly");
          const store = tx.objectStore("state");
          const out: Record<string, unknown> = {};
          for (const name of raw.sections ?? []) {
            const get = store.get(`section:${name}`);
            get.onsuccess = () => {
              out[name] = get.result;
            };
            get.onerror = () => reject(get.error);
          }
          tx.oncomplete = () => resolve(out);
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      }
      return raw.state ?? null;
    } finally {
      db.close();
    }
  });
}

function selectedRepo(page: Page) {
  return page.locator('[data-testid="repo-row"][data-selected="true"]');
}

/** The focused control and the row that owns it (for drawer focus-return checks). */
function focusedControl(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return {
      tag: el?.tagName ?? null,
      row: el?.closest('[data-testid="repo-row"]')?.getAttribute("data-repo") ?? null,
      inMain: el?.tagName === "MAIN" || el?.tagName === "BODY",
    };
  });
}

test.describe("Asterism web smoke", () => {
  test("first visit loads the demo snapshot and shows the main view", async ({ page }) => {
    const tracker = await openApp(page);

    // Demo-mode badge in the sidebar.
    await expect(page.locator("aside").getByText("範例體驗快照").first()).toBeVisible();
    // Explore is the default landing view and renders repo rows.
    await expect(page.getByTestId("repo-row").first()).toBeVisible();
    expect(await page.getByTestId("repo-row").count()).toBeGreaterThan(0);

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Explore: J / K move the keyboard selection", async ({ page }) => {
    await openApp(page);

    const rows = page.getByTestId("repo-row");
    expect(await rows.count()).toBeGreaterThan(1);

    const firstRepo = await rows.nth(0).getAttribute("data-repo");
    const secondRepo = await rows.nth(1).getAttribute("data-repo");

    expect(await selectedRepo(page).count()).toBe(1);
    expect(await selectedRepo(page).getAttribute("data-repo")).toBe(firstRepo);

    await page.keyboard.press("j");
    await expect(selectedRepo(page)).toHaveAttribute("data-repo", secondRepo ?? "");

    await page.keyboard.press("k");
    await expect(selectedRepo(page)).toHaveAttribute("data-repo", firstRepo ?? "");
  });

  test("Explore: S keeps, X skips, Z restores", async ({ page }) => {
    await openApp(page);

    const rows = page.getByTestId("repo-row");
    const before = await rows.count();
    const target = (await selectedRepo(page).getAttribute("data-repo")) ?? "";

    // S = keep (save to library)
    await page.keyboard.press("s");
    await expect(page.locator(".toast-pill")).toBeVisible();
    await expect
      .poll(async () => page.getByTestId("repo-row").count())
      .toBeLessThan(before);
    await expect(page.locator(".toast-pill")).toContainText(target);

    // Z = undo the last decision
    await page.keyboard.press("z");
    await expect
      .poll(async () => page.getByTestId("repo-row").count())
      .toBe(before);
    await expect(page.locator(".toast-pill")).toBeVisible();

    // X = skip
    const skipped = (await selectedRepo(page).getAttribute("data-repo")) ?? "";
    await page.keyboard.press("x");
    await expect(page.locator(".toast-pill")).toBeVisible();
    await expect
      .poll(async () => page.getByTestId("repo-row").count())
      .toBeLessThan(before);
    await expect(page.locator(".toast-pill")).toContainText(skipped);

    // Undo the skip as well so the suite leaves no decision behind.
    await page.keyboard.press("z");
    await expect
      .poll(async () => page.getByTestId("repo-row").count())
      .toBe(before);
  });

  test("Explore: Z walks back multiple decisions and ignores modifier or repeat keys", async ({ page }) => {
    await openApp(page);

    const before = await page.getByTestId("repo-row").count();
    const rows = page.getByTestId("repo-row");
    expect(before).toBeGreaterThan(2);

    const first = (await rows.nth(0).getAttribute("data-repo")) ?? "";
    const second = (await rows.nth(1).getAttribute("data-repo")) ?? "";

    // Two decisions in a row (keep then skip).
    await page.keyboard.press("s");
    await expect.poll(async () => page.getByTestId("repo-row").count()).toBe(before - 1);
    await page.keyboard.press("x");
    await expect.poll(async () => page.getByTestId("repo-row").count()).toBe(before - 2);

    // Chords and auto-repeat must not pop the undo stack.
    await page.evaluate(() => {
      for (const init of [
        { ctrlKey: true },
        { metaKey: true },
        { altKey: true },
        { repeat: true },
      ]) {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "z", bubbles: true, cancelable: true, ...init }),
        );
      }
    });
    expect(await page.getByTestId("repo-row").count()).toBe(before - 2);

    // First Z restores the second (skipped) repo, second Z restores the first.
    await page.keyboard.press("z");
    await expect.poll(async () => page.getByTestId("repo-row").count()).toBe(before - 1);
    await page.keyboard.press("z");
    await expect.poll(async () => page.getByTestId("repo-row").count()).toBe(before);
    await expect(
      page.locator(`[data-testid="repo-row"][data-repo="${first}"]`),
    ).toHaveCount(1);
    await expect(
      page.locator(`[data-testid="repo-row"][data-repo="${second}"]`),
    ).toHaveCount(1);
  });

  test("Explore: NEW badges and the N-only-new filter work after a sync with new repos", async ({ page }) => {
    await openApp(page);

    const before = await page.getByTestId("repo-row").count();
    expect(before).toBeGreaterThan(2);
    const firstRepo = (await page.getByTestId("repo-row").nth(0).getAttribute("data-repo")) ?? "";
    const secondRepo = (await page.getByTestId("repo-row").nth(1).getAttribute("data-repo")) ?? "";

    // Asserted, not annotated: TS cannot see the callback's write and would narrow to `null`.
    let state = null as Record<string, unknown> | null;
    await expect
      .poll(
        async () => {
          state = await readPersistedState(page);
          return Boolean(state);
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    if (!state) throw new Error("demo state was not persisted");

    await page.evaluate(
      ({ savedState, freshRepo }) => {
        const next = { ...savedState, newRepoKeys: [freshRepo] };
        localStorage.setItem(
          "asterism_v2_state_fallback",
          JSON.stringify({
            __asterismEnvelope: 1,
            revision: 9999,
            savedAt: Date.now() + 60_000_000,
            state: next,
          }),
        );
      },
      { savedState: state, freshRepo: firstRepo },
    );
    await page.reload();

    const firstRow = page.locator(`[data-testid="repo-row"][data-repo="${firstRepo}"]`);
    const secondRow = page.locator(`[data-testid="repo-row"][data-repo="${secondRepo}"]`);
    await expect(firstRow).toBeVisible();
    await expect(firstRow.getByTestId("new-badge")).toHaveCount(1);
    await expect(secondRow.getByTestId("new-badge")).toHaveCount(0);

    const toggle = page.getByTestId("only-new-toggle");
    await expect(toggle).toBeEnabled();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await page.keyboard.press("n");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("repo-row")).toHaveCount(1);
    await expect(firstRow).toBeVisible();

    await page.keyboard.press("n");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => page.getByTestId("repo-row").count()).toBe(before);

    // The N shortcut is documented in the keyboard shortcuts dialog.
    await page.keyboard.press("?");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("切換「只看新訊號」篩選")).toBeVisible();
    const onlyNewRow = dialog.getByText("切換「只看新訊號」篩選").locator("..");
    await expect(onlyNewRow.locator("kbd")).toHaveText("N");
  });

  test("Explore: S / X / O act on the focused row, not on another row", async ({ page }) => {
    await openApp(page);

    const rows = page.getByTestId("repo-row");
    expect(await rows.count()).toBeGreaterThan(2);

    const selectedBefore = await selectedRepo(page).getAttribute("data-repo");

    // Walk the selection to the third row so its controls are the tab-reachable ones.
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    const focusedRepo = await selectedRepo(page).getAttribute("data-repo");
    expect(focusedRepo).not.toBe(selectedBefore);

    // The keep button of the selected row is reachable with Tab (roving tab index).
    const keepButton = rows.nth(2).getByRole("button", { name: /收錄|Keep/ }).first();
    await expect(keepButton).toHaveAttribute("tabindex", "0");
    await keepButton.focus();

    const before = await rows.count();
    await page.keyboard.press("x");
    await expect.poll(async () => page.getByTestId("repo-row").count()).toBeLessThan(before);

    // The focused row was skipped, the previously selected row was left alone.
    await expect(
      page.locator(`[data-testid="repo-row"][data-repo="${focusedRepo}"]`),
    ).toHaveCount(0);
    await expect(
      page.locator(`[data-testid="repo-row"][data-repo="${selectedBefore}"]`),
    ).toHaveCount(1);
  });

  test("Explore: only the selected row keeps its controls in the tab order", async ({ page }) => {
    await openApp(page);

    const rows = page.getByTestId("repo-row");
    expect(await rows.count()).toBeGreaterThan(2);

    const keepButtons = rows.getByRole("button", { name: /收錄|Keep/ });

    // The first row starts selected: only its controls are tab stops.
    await expect(keepButtons.nth(0)).toHaveAttribute("tabindex", "0");
    await expect(keepButtons.nth(1)).toHaveAttribute("tabindex", "-1");
    await expect(keepButtons.nth(2)).toHaveAttribute("tabindex", "-1");

    // Moving the selection moves the tab stop with it.
    await page.keyboard.press("j");
    await expect(keepButtons.nth(0)).toHaveAttribute("tabindex", "-1");
    await expect(keepButtons.nth(1)).toHaveAttribute("tabindex", "0");

    // The number of tab stops never grows with the number of rows: exactly one row
    // (checkbox, slug, GitHub link, why, brief, keep, skip, curators) contributes focusable controls.
    const tabbable = await page.locator('[data-testid="repo-row"] [tabindex="0"]').count();
    expect(tabbable).toBe(8);
  });

  test("Explore: the arrow keys scroll instead of hijacking a focused control", async ({ page }) => {
    await openApp(page);

    const rows = page.getByTestId("repo-row");
    const selectedBefore = await selectedRepo(page).getAttribute("data-repo");

    // Focus a row control: the arrow keys must keep their native behaviour there.
    await rows.nth(0).getByRole("button", { name: /收藏|收錄|Keep/ }).first().focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");

    await expect(selectedRepo(page)).toHaveAttribute("data-repo", selectedBefore ?? "");
  });

  test("Explore: the N shortcut explains itself when there are no new signals", async ({ page }) => {
    await openApp(page);

    const toggle = page.getByTestId("only-new-toggle");
    await expect(toggle).toHaveAttribute("aria-disabled", "true");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    // The first rows can be on screen a moment before the shortcuts listen, and the first
    // selection clears the notice. Without new signals N changes nothing, so it can be repeated.
    await expect(async () => {
      await page.keyboard.press("n");
      await expect(page.getByTestId("explore-shortcut-notice")).toContainText(
        /沒有新訊號.*同步星標/,
        { timeout: 1_000 },
      );
    }).toPass({ timeout: 10_000 });
    // The filter must not turn on.
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  });
  test("Explore: open the triage drawer with Enter and close it with Escape", async ({ page }) => {
    const tracker = await openApp(page);

    const target = (await selectedRepo(page).getAttribute("data-repo")) ?? "";

    await page.keyboard.press("Enter");
    const drawer = page.getByTestId("triage-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-repo", target);
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[data-testid="triage-drawer"]')),
      ),
    ).toBe(true);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    // focus returns to the row control that opened the drawer, not MAIN/BODY.
    await expect.poll(() => focusedControl(page)).toEqual({
      tag: "BUTTON",
      row: target,
      inMain: false,
    });

    // Closing with the header button lands on the same row control too.
    await page.keyboard.press("Enter");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-repo", target);
    await drawer.getByRole("button", { name: "關閉抽屜" }).click();
    await expect(drawer).toBeHidden();
    await expect.poll(() => focusedControl(page)).toEqual({
      tag: "BUTTON",
      row: target,
      inMain: false,
    });

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Explore: after deciding in the drawer, closing returns focus to a neighbouring row", async ({
    page,
  }) => {
    const tracker = await openApp(page);

    await page.keyboard.press("Enter");
    const drawer = page.getByTestId("triage-drawer");
    await expect(drawer).toBeVisible();
    const decided = await drawer.getAttribute("data-repo");

    // Keep the repo: it leaves the Explore list and the drawer advances to the next one.
    await page.keyboard.press("s");
    await expect.poll(async () => drawer.getAttribute("data-repo")).not.toBe(decided);
    await expect(
      page.locator(`[data-testid="repo-row"][data-repo="${decided ?? ""}"]`),
    ).toHaveCount(0);
    const nextRepo = await drawer.getAttribute("data-repo");

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect.poll(() => focusedControl(page)).toEqual({
      tag: "BUTTON",
      row: nextRepo,
      inMain: false,
    });

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Library shows the saved repository", async ({ page }) => {
    await openApp(page);

    const target = (await selectedRepo(page).getAttribute("data-repo")) ?? "";
    await page.keyboard.press("s");
    await expect(page.locator(".toast-pill")).toBeVisible();

    await page.getByTestId("nav-library").click();
    await expect(page.getByRole("heading", { name: "我的清單" })).toBeVisible();

    const saved = page.getByTestId("library-saved-item");
    await expect(saved.first()).toBeVisible();
    expect(await saved.count()).toBeGreaterThan(0);
    await expect(
      page.locator(`[data-testid="library-saved-item"][data-repo="${target}"]`),
    ).toHaveCount(1);
  });

  test("Explore: long lists mount incrementally and J scrolls past the page boundary", async ({ page }) => {
    await openApp(page);

    // Asserted, not annotated: TS cannot see the callback's write and would narrow to `null`.
    let state = null as Record<string, unknown> | null;
    await expect
      .poll(
        async () => {
          state = await readPersistedState(page);
          return Boolean(state);
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    if (!state) throw new Error("demo state was not persisted");

    const persisted = state as {
      config: { tastemakers: Array<{ login: string }> };
      repos: Record<string, unknown>;
      events: Array<Record<string, unknown>>;
    };
    const tm1 = persisted.config.tastemakers[0]?.login;
    const tm2 = persisted.config.tastemakers[1]?.login;
    if (!tm1 || !tm2) throw new Error("demo state needs two tastemakers");
    const stamp = "2026-12-17T09:00:00Z";
    const bulkCount = 220;
    for (let i = 0; i < bulkCount; i += 1) {
      const repoFullName = `bulk/repo-${String(i).padStart(3, "0")}`;
      persisted.repos[repoFullName] = {
        fullName: repoFullName,
        description: "Bulk repository for long-list rendering checks",
        language: "TypeScript",
        stars: 500,
        topics: ["devtools"],
        createdAt: "2026-01-01T00:00:00Z",
        pushedAt: stamp,
        archived: false,
        htmlUrl: `https://github.com/${repoFullName}`,
      };
      persisted.events.push({
        login: tm1,
        repo: repoFullName,
        starredAt: stamp,
        starsWhenSeen: 100,
      });
      persisted.events.push({
        login: tm2,
        repo: repoFullName,
        starredAt: stamp,
        starsWhenSeen: 100,
      });
    }

    await page.evaluate((env) => {
      localStorage.setItem("asterism_v2_state_fallback", JSON.stringify(env));
    }, { __asterismEnvelope: 1, revision: 9999, savedAt: Date.now() + 60_000_000, state: persisted });
    await page.reload();

    await expect(page.getByTestId("repo-row").first()).toBeVisible();
    // Only the first incremental page is mounted, well below the 220+ live rows.
    expect(await page.getByTestId("repo-row").count()).toBe(80);

    // Walk past the first page with J: the next page mounts, selection follows and scrolls into view.
    for (let i = 0; i < 85; i += 1) await page.keyboard.press("j");

    const selected = page.locator('[data-testid="repo-row"][aria-current="true"]');
    await expect(selected).toHaveCount(1);
    await expect(selected).toHaveAttribute("data-selected", "true");
    // Web-first assertion: 85 rapid key presses may still be draining through React when the
    // single-row count above is first satisfied, so the position must be allowed to settle.
    await expect(selected).toHaveAttribute("aria-posinset", "86");

    const mountedAfter = await page.getByTestId("repo-row").count();
    expect(mountedAfter).toBeGreaterThan(80);
    expect(mountedAfter).toBeLessThanOrEqual(160);
    expect(mountedAfter).toBeLessThan(bulkCount);

    const box = await selected.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(900);
  });

  test("People shows the cold-start card with Starter Packs on a fresh session", async ({ page }) => {
    const tracker = await openApp(page);

    await page.getByTestId("nav-people").click();
    const card = page.getByTestId("coldstart-card");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("coldstart-pack-ai-infra")).toBeVisible();

    // The roster is revealed on demand and stays a plain, keyboard-reachable list.
    await card.getByTestId("coldstart-pack-ai-infra-preview").click();
    await expect(card.getByTestId("coldstart-pack-ai-infra-roster")).toBeVisible();

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("People: applying a Starter Pack tracks the roster and reports the count", async ({ page }) => {
    const tracker = await openApp(page);

    await page.getByTestId("nav-people").click();
    const card = page.getByTestId("coldstart-card");
    await card.getByTestId("coldstart-pack-ai-infra").getByRole("button", { name: "套用此組合" }).click();
    // applying a pack from demo mode must be confirmed explicitly first.
    await page.getByTestId("safety-confirm-dialog").getByTestId("safety-confirm-ok").click();

    // The applied pack is reported through a toast with the added/skipped counts.
    await expect(page.locator(".toast-pill")).toBeVisible();
    await expect(page.locator(".toast-pill")).toContainText("Starter Pack");

    // The People list now shows the pack members.
    await expect(page.getByText("@karpathy").first()).toBeVisible();

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Settings exposes the GitHub following import with a cancellable preview", async ({ page }) => {
    const tracker = await openApp(page);

    await page.getByTestId("nav-settings").click();
    const section = page.getByTestId("github-following-import");
    await expect(section).toBeVisible();

    // Without a configured login the panel points back to the login field.
    await expect(section.getByTestId("coldstart-following-import-needs-login")).toBeVisible();

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Settings opens and accepts a GitHub login without errors", async ({ page }) => {
    const tracker = await openApp(page);

    await page.getByTestId("nav-settings").click();
    const login = page.getByTestId("github-login-input");
    await expect(login).toBeVisible();

    await login.fill("octocat");
    await expect(login).toHaveValue("octocat");

    // No error state is rendered for the login field, and no page error fired.
    await expect(page.locator(".toast-pill")).toHaveCount(0);
    expect(tracker.pageErrors).toEqual([]);
    // The smoke suite must never reach the real GitHub API.
    expect(tracker.blockedExternal).toEqual([]);
  });

  test("an orphaned section keeps its real value through reload and the autosave window", async ({ page }) => {
    await openApp(page);
    await expect
      .poll(async () => (await readPersistedState(page)) !== null, { timeout: 10_000 })
      .toBe(true);
    const seed = async () =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open("asterism_v2", 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction("state", "readwrite");
          const store = tx.objectStore("state");
          const get = store.get("primary");
          get.onsuccess = () => {
            const meta = get.result as { sections: string[] };
            store.put(
              {
                "real-1": {
                  repo: "real-1",
                  decision: "keep",
                  decidedAt: "2026-01-01T00:00:00Z",
                  actionId: "real-action",
                },
              },
              "section:decisions",
            );
            store.put(
              { ...meta, sections: meta.sections.filter((n) => n !== "decisions") },
              "primary",
            );
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
      });
    await seed();
    await page.reload();
    await expect(page.getByTestId("repo-row").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_500); // longer than the 500ms autosave debounce
    const decisions = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("asterism_v2", 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const value = await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
        const get = db.transaction("state", "readonly").objectStore("state").get("section:decisions");
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      db.close();
      return value;
    });
    expect(Object.keys(decisions ?? {})).toContain("real-1");
  });

  test("a stale second tab is refused, keeps a recovery backup and pauses autosave until reload", async ({
    page,
    context,
  }) => {
    await openApp(page);
    await expect
      .poll(async () => (await readPersistedState(page)) !== null, { timeout: 10_000 })
      .toBe(true);
    const second = await context.newPage();
    await openApp(second);

    // Tab one commits a newer revision.
    await page.keyboard.press("s");
    await expect(page.locator(".toast-pill")).toBeVisible();
    await page.waitForTimeout(1_200);

    // Tab two (stale base) tries to save: refused, with reload / export actions.
    await second.keyboard.press("s");
    const toast = second.locator(".toast-pill");
    await expect(toast).toBeVisible();
    await expect(toast.getByRole("button", { name: "重新載入" })).toBeVisible({ timeout: 10_000 });
    await expect(toast.getByRole("button", { name: "匯出未存改動" })).toBeVisible();

    // Reloading offers (never auto-merges) the recovery backup.
    await second.reload();
    await expect(second.getByTestId("repo-row").first()).toBeVisible();
    await second.getByTestId("nav-settings").click();
    await expect(second.getByTestId("recovery-backups")).toBeVisible({ timeout: 10_000 });
  });

  test("People: demo cold-start copy is sample-aware, not empty-list wording", async ({ page }) => {
    const tracker = await openApp(page);

    await page.getByTestId("nav-people").click();
    const card = page.getByTestId("coldstart-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText("目前顯示的是範例追蹤名單");
    await expect(card).toContainText(/套用 Starter Pack.*取代範例/);
    await expect(card).not.toContainText("還沒追蹤任何人");
    await expect(page.getByRole("tab", { name: /追蹤中/ })).toContainText("8");

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Settings: invalid JSON import shows a localized error without raw parser text", async ({
    page,
  }) => {
    const tracker = await openApp(page);

    await page.getByTestId("nav-settings").click();
    await page.locator("select").first().selectOption("en");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

    await page.locator('input[type="file"]').setInputFiles({
      name: "bad.json",
      mimeType: "application/json",
      buffer: Buffer.from("{bad", "utf8"),
    });
    const toast = page.locator(".toast-pill");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("The JSON is malformed");
    await expect(toast).not.toContainText("Expected property name");
    await expect(toast).not.toContainText("JSON 語法錯誤");

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Star Manager, star chart and gist sync are wired into the app", async ({ page }) => {
    const tracker = await openApp(page);

    // The Library acts on the store: a new list survives leaving the page.
    await page.getByTestId("nav-library").click();
    await page.getByRole("button", { name: "新增清單" }).click();
    await page.getByRole("textbox", { name: "新增清單" }).fill("E2E 清單");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "E2E 清單" })).toBeVisible();
    await page.getByRole("tab", { name: /^版本雷達/ }).click();
    await expect(page.getByRole("button", { name: "立即掃描最新版本" })).toBeEnabled();

    await page.getByTestId("nav-settings").click();
    await page.getByTestId("gist-studio-open").click();
    await expect(page.getByTestId("gist-sync-dialog")).toBeVisible();
    await page.getByTestId("gist-sync-close").click();

    // A repository of the star chart opens in the drawer, with the people who starred it.
    // The local bridge answers on localhost, so keep the brief from calling a real model.
    await page.route("**/api/local/proxy", (route) => route.abort());
    await page.getByTestId("nav-people").click();
    await page.getByRole("tab", { name: /^品味畫像/ }).click();
    await page.locator(".cg-node").first().press("Enter");
    const repo = page.getByTestId("constellation-card").locator("li button").first();
    const name = await repo.getAttribute("title");
    await repo.click();
    const drawer = page.getByTestId("triage-drawer");
    await expect(drawer).toHaveAttribute("data-repo", name ?? "");
    await expect(drawer.getByTestId("drawer-starred-by")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByTestId("nav-library").click();
    const releasesTab = page.getByRole("tab", { name: /^版本雷達/ });
    await expect(releasesTab).toHaveAttribute("aria-selected", "true");
    await page.getByRole("tab", { name: /^全部星標/ }).click();
    await expect(page.getByRole("button", { name: /^E2E 清單/ })).toBeVisible();
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Library imports stars from another tool and compares similar tools", async ({ page }) => {
    const tracker = await openApp(page);
    await page.getByTestId("nav-library").click();
    await expect(page.getByTestId("library-health")).toContainText("/100");
    const total = page.getByRole("tab", { name: /^全部星標/ }).locator(".tabular");
    const before = Number(await total.textContent());
    await expect(page.getByTestId("nav-library")).toContainText(String(before));

    await page.getByRole("button", { name: "匯入星標" }).click();
    const dialog = page.getByTestId("library-import-dialog");
    await dialog
      .getByRole("textbox")
      .fill("## E2E 匯入\n- [Tool](https://github.com/e2e-owner/e2e-tool) - 測試 #cli");
    await expect(dialog.getByTestId("library-import-preview")).toContainText("將新增 1 個專案、1 個清單");
    await dialog.getByRole("button", { name: "確認匯入" }).click();
    await expect(dialog.getByRole("status")).toContainText("已新增 1 個專案");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: /^E2E 匯入/ }).click();
    await expect(page.locator('li[data-repo="e2e-owner/e2e-tool"]')).toBeVisible();
    await expect(total).toHaveText(String(before + 1));
    await expect(page.getByTestId("nav-library")).toContainText(String(before + 1));

    await page.getByRole("tab", { name: /^相似工具/ }).click();
    await page.getByRole("button", { name: "並排比較" }).first().click();
    await expect(page.getByTestId("compare-stars")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("library-compare-dialog")).toHaveCount(0);
    expect(tracker.pageErrors).toEqual([]);
  });
});
