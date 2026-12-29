import { expect, test } from "@playwright/test";

test("GitHub write switches belong to the verified account and cannot be enabled by a backup", async ({ page, baseURL }) => {
  await page.route("**/*", (route) => new URL(route.request().url()).origin === baseURL
    ? route.continue() : route.abort());
  await page.addInitScript(() => {
    const a = "fixture-token-a";
    const b = "fixture-token-b";
    const requests: Array<{ method: string; url: string; owner: string; mutation: boolean }> = [];
    let token = a;
    let state = { __asterismEnvelope: 1, revision: 1, savedAt: Date.now(), state: {
      version: 2, demoSeed: false, config: { mode: "live", me: "fixture-a", uiLanguage: "en" },
    } };
    Object.assign(window, {
      mockGithubWrites: requests,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => 0,
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
          if (cmd === "desktop_bootstrap") return { available: true, hasGithubToken: false };
          if (cmd === "secret_get") return args.key === "github_token" ? token : "";
          if (cmd === "secret_set" && args.key === "github_token") token = String(args.value);
          if (cmd === "storage_load_state") return state;
          if (cmd === "storage_save_state") state = args.value as typeof state;
          if (cmd !== "desktop_http_request") return null;
          const req = args.req as { method: string; url: string; body?: string; headers?: Record<string, string> };
          if (new URL(req.url).origin !== "https://api.github.com") throw new Error("Unexpected mock destination");
          const auth = req.headers?.Authorization;
          const owner = auth === `Bearer ${a}` ? "a" : auth === `Bearer ${b}` ? "b" : "none";
          const mutation = req.method === "PUT" || req.method === "DELETE"
            || (req.method === "POST" && /"query":"\s*mutation\b/.test(req.body ?? ""));
          requests.push({ method: req.method, url: req.url, owner, mutation });
          const user = req.url === "https://api.github.com/user";
          return {
            status: user && owner === "none" ? 401 : 200, headers: {},
            text: JSON.stringify(user ? { id: owner === "a" ? 41 : 42, login: `fixture-${owner}` } : []),
          };
        },
      },
    });
  });

  const requests = () => page.evaluate(() => (window as unknown as {
    mockGithubWrites: Array<{ method: string; url: string; owner: string; mutation: boolean }>;
  }).mockGithubWrites);
  const verified = async (owner: string) => {
    await expect.poll(async () => (await requests()).some((request) =>
      request.url === "https://api.github.com/user" && request.owner === owner)).toBe(true);
  };
  await page.goto("/");
  await verified("a");
  await page.getByTestId("nav-settings").click();
  await expect(page.locator("#settings-section-github")).toBeVisible();
  const fold = page.getByTestId("settings-github-form-toggle");
  if (await fold.getAttribute("aria-expanded") === "false") await fold.click();
  const star = page.getByTestId("github-star-sync-switch");
  await expect(star).not.toBeChecked();
  await star.click();
  await expect(star).toBeChecked();

  const pat = page.locator("#settings-github-pat input, input#settings-github-pat");
  await pat.fill("fixture-token-b");
  await pat.blur();
  await verified("b");
  await expect(star).not.toBeChecked();

  const timestamp = new Date().toISOString();
  await page.getByTestId("settings-data-backup").locator('input[type="file"]').setInputFiles({
    name: "fixture.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      version: 2, demoSeed: false,
      config: { mode: "live", me: "fixture-a", uiLanguage: "en", syncKeepToGithub: true, syncFollowToGithub: true, syncListsToGithub: true },
      syncQueue: { updatedAt: timestamp, items: [
        { id: "legacy", kind: "star_repo", target: "fixture-owner/fixture-repo", enqueuedAt: timestamp, attempts: 0, status: "pending" },
      ] },
    })),
  });
  await expect(page.getByTestId("restore-pre-import")).toBeVisible();
  await expect(star).not.toBeChecked();
  await expect(page.getByTestId("github-follow-sync-switch")).not.toBeChecked();
  await expect(page.getByTestId("github-lists-sync-switch")).not.toBeChecked();
  await star.click();
  await expect(star).toBeChecked();
  await page.getByTestId("github-stars-sync-now").click();
  await expect.poll(async () => (await requests()).some(({ owner, url }) =>
    owner === "b" && url.includes("/users/fixture-a/starred"))).toBe(true);
  await expect(page.getByTestId("github-sync-queue-status")).toHaveCount(0);
  expect((await requests()).filter(({ mutation }) => mutation)).toEqual([]);
});

const claimScenarios = {
  star: "two browser pages claim a pending GitHub write only once",
  stale: "a stale page leaves another page's pending GitHub write available",
  lists: "a foreground Lists sync cannot replay a queue retry claimed by another page",
  recoverLists: "a second page can verify and then abandon an unconfirmed Lists attempt by keyboard",
} as const;

for (const [scenario, title] of Object.entries(claimScenarios)) {
  const stale = scenario === "stale";
  const recovering = scenario === "recoverLists";
  const lists = scenario === "lists" || recovering;
  test(title, async ({ context, page: first, baseURL }) => {
    await context.route("**/*", (route) => new URL(route.request().url()).origin === baseURL
      ? route.continue() : route.abort());
    const target = "fixture-owner/fixture-repo";
    const path = lists ? "/graphql" : `/user/starred/${target}`;
    const calls: Array<{ method: string; path: string; operation?: string }> = [];
    let uncertain = recovering;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await context.exposeBinding("mockQueuedGithubRequest", async ({ page }, req: {
      method: string; url: string; headers?: Record<string, string>; body?: string;
    }) => {
      const url = new URL(req.url);
      if (url.origin !== "https://api.github.com") throw new Error("Unexpected mock destination");
      expect(req.headers?.Authorization).toBe("Bearer fixture-queued-token");
      const operation = lists && url.pathname === path
        ? (req.body?.includes("createUserList") ? "create" : "query") : undefined;
      calls.push({ method: req.method, path: url.pathname, ...(operation ? { operation } : {}) });
      if (url.pathname === "/user") {
        return { status: 200, headers: {}, text: '{"id":41,"login":"fixture-account"}' };
      }
      if (req.method === "GET" && url.pathname === path) {
        if (page === first) await held;
        return { status: 404, headers: {}, text: "" };
      }
      if (operation === "query") {
        return { status: 200, headers: {}, text: JSON.stringify({ data: { viewer: { lists: {
          nodes: [], totalCount: 0, pageInfo: { endCursor: null, hasNextPage: false },
        } } } }) };
      }
      if (operation === "create") {
        if (uncertain) return { status: 200, headers: {}, text: '{"data":' };
        if (page === first) await held;
        return { status: 200, headers: {}, text: '{"data":{"createUserList":{"list":{"id":"fixture-list"}}}}' };
      }
      return { status: req.method === "GET" ? 200 : 204, headers: {}, text: "[]" };
    });
    await context.addInitScript(({ target, lists, stale }) => {
      const now = new Date().toISOString();
      const collections = [{ id: "fixture-local-list", name: "Fixture List", createdAt: now, repoFullNames: [] }];
      if (!localStorage.getItem("test:seeded-write-journal")) {
        localStorage.setItem("test:seeded-write-journal", "1");
        localStorage.setItem("asterism:github-write-permissions:41", JSON.stringify({ revision: 1, star: !lists, lists }));
        localStorage.setItem("asterism:github-write-account:41", JSON.stringify({
          collections: lists ? collections : undefined,
          jobs: [{ id: "shared-fixture", kind: lists ? "sync_lists" : "star_repo", target: lists ? "global" : target,
            enqueuedAt: now, attempts: 0, status: "pending" }],
        }));
      }
      const isStalePage = location.search.includes("stale");
      const state = {
        __asterismEnvelope: 1, revision: stale && !isStalePage ? 1000 : 1, savedAt: Date.now(),
        state: { version: 2, demoSeed: false, config: { mode: "live", me: "fixture-account", uiLanguage: "en" },
          starCollections: lists ? collections : [],
          decisions: isStalePage ? {} : { [target]: { repo: target, decision: "keep", decidedAt: now } } },
      };
      Object.assign(window, {
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
        __TAURI_INTERNALS__: {
          transformCallback: () => 0,
          invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
            if (cmd === "desktop_bootstrap") return { available: true, hasGithubToken: false };
            if (cmd === "secret_get") return args.key === "github_token" ? "fixture-queued-token" : "";
            if (cmd === "storage_load_state") return state;
            if (cmd === "desktop_http_request") {
              return (Reflect.get(window, "mockQueuedGithubRequest") as (req: unknown) => Promise<unknown>)(args.req);
            }
            return null;
          },
        },
      });
    }, { target, lists, stale });
    const second = await context.newPage();
    try {
      await second.goto(stale ? "/?stale=1#settings-section-github" : "/#settings-section-github");
      const writes = () => calls.filter((call) => call.path === path);
      if (stale) {
        await expect(second.getByTestId("github-sync-queue-status")).toBeVisible();
        await second.getByTestId("github-stars-sync-now").click();
        await expect.poll(() => calls.some(({ path }) => path === "/users/fixture-account/starred")).toBe(true);
        await expect(second.getByTestId("github-stars-sync-now")).toBeEnabled();
        expect(writes()).toEqual([]);
        const retained = await second.evaluate(() => JSON.parse(localStorage.getItem("asterism:github-write-account:41")!).jobs);
        expect(retained).toMatchObject([{ id: "shared-fixture" }]);
      }
      // Finish the stale page's local hydration and sync before the newer snapshot can
      // refresh their shared IndexedDB storage.
      await first.goto("/#settings-section-github");
      await first.getByTestId("github-sync-queue-retry").click();
      if (lists) {
        const expected = [{ method: "POST", path, operation: "query" }, { method: "POST", path, operation: "create" }];
        await expect.poll(writes).toEqual(expected);
        const journal = () => second.evaluate(() => JSON.parse(localStorage.getItem("asterism:github-write-account:41")!));
        expect((await journal()).submitted).toEqual(["shared-fixture"]);
        if (recovering) {
          await second.reload();
          const verify = second.getByTestId("github-lists-review");
          const abandon = second.getByTestId("github-lists-abandon");
          await expect(verify).toBeEnabled();
          await verify.press("Enter");
          const reviewed = [...expected, { method: "POST", path, operation: "query" }];
          await expect.poll(writes).toEqual(reviewed);
          await expect(abandon).toBeEnabled();
          expect((await journal()).submitted).toEqual(["shared-fixture"]);
          await abandon.press("Enter");
          const dialog = second.getByTestId("safety-confirm-dialog");
          await expect(dialog).toContainText("GitHub may already have applied the change");
          await dialog.getByTestId("safety-confirm-cancel").press("Enter");
          await expect(dialog).toHaveCount(0);
          expect((await journal()).submitted).toEqual(["shared-fixture"]);
          await abandon.press("Enter");
          await dialog.getByTestId("safety-confirm-ok").press("Enter");
          await expect(dialog).toHaveCount(0);
          await expect(second.getByTestId("github-sync-queue-status")).toHaveCount(0);
          expect(writes()).toEqual(reviewed);
          expect((await journal()).jobs).toEqual([]);
          uncertain = false;
          const manage = second.getByTestId("settings-github-form-toggle");
          const foreground = second.getByTestId("github-lists-sync-now");
          if (!await foreground.isVisible()) await manage.click();
          await expect(foreground).toBeVisible();
          await expect(foreground).toBeEnabled();
          await foreground.click();
          await expect.poll(writes).toEqual([...reviewed, ...expected]);
          await expect(second.getByTestId("github-sync-queue-status")).toHaveCount(0);
          return;
        }
        const manage = second.getByTestId("settings-github-form-toggle");
        if (await manage.getAttribute("aria-expanded") === "false") await manage.click();
        const foreground = second.getByTestId("github-lists-sync-now");
        await expect(foreground).toBeEnabled();
        await foreground.click();
        await expect(second.getByTestId("github-lists-sync-result")).toBeVisible();
        expect(writes()).toEqual(expected);
        expect((await journal()).submitted).toEqual(["shared-fixture"]);
        release();
        await expect(first.getByTestId("github-sync-queue-status")).toHaveCount(0);
        expect(writes()).toEqual(expected);
        return;
      }
      await expect.poll(writes).toEqual([{ method: "GET", path }]);
      const alternate = second.getByTestId("github-sync-queue-retry");
      await alternate.click();
      await expect(alternate).toBeEnabled();
      expect(writes()).toEqual([{ method: "GET", path }]);
      release();
      await expect.poll(writes).toEqual([{ method: "GET", path }, { method: "PUT", path }]);
      await expect(first.getByTestId("github-sync-queue-status")).toHaveCount(0);
    } finally {
      release();
    }
  });
}
