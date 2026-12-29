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
  ordering: "two browser pages sequence a dispatched DELETE before draining a newer Keep",
  lists: "a foreground Lists sync cannot replay a queue retry claimed by another page",
  recoverLists: "a second page can verify and then abandon an unconfirmed Lists attempt by keyboard",
} as const;

for (const [scenario, title] of Object.entries(claimScenarios)) {
  const stale = scenario === "stale";
  const ordering = scenario === "ordering";
  const recovering = scenario === "recoverLists";
  const lists = scenario === "lists" || recovering;
  test(title, async ({ context, page: first, baseURL }) => {
    await context.route("**/*", (route) => new URL(route.request().url()).origin === baseURL
      ? route.continue() : route.abort());
    const target = "fixture-owner/fixture-repo";
    const unrelated = "fixture-owner/unrelated";
    const path = lists ? "/graphql" : `/user/starred/${target}`;
    const unrelatedPath = `/user/starred/${unrelated}`;
    const calls: Array<{ method: string; path: string; operation?: string }> = [];
    let uncertain = recovering;
    let starred = ordering;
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
      if (ordering && url.pathname === path) {
        if (req.method === "GET") return { status: starred ? 204 : 404, headers: {}, text: "" };
        if (req.method === "DELETE") { await held; starred = false; }
        if (req.method === "PUT") starred = true;
        return { status: 204, headers: {}, text: "" };
      }
      if (ordering && url.pathname === unrelatedPath) {
        return { status: req.method === "GET" ? 404 : 204, headers: {}, text: "" };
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
    await context.addInitScript(({ target, unrelated, lists, stale, ordering }) => {
      const now = new Date().toISOString();
      const collections = [{ id: "fixture-local-list", name: "Fixture List", createdAt: now, repoFullNames: [] }];
      if (!localStorage.getItem("test:seeded-write-journal")) {
        localStorage.setItem("test:seeded-write-journal", "1");
        localStorage.setItem("asterism:github-write-permissions:41", JSON.stringify({ revision: 1, star: !lists, lists }));
        localStorage.setItem("asterism:github-write-account:41", JSON.stringify({
          collections: lists ? collections : undefined,
          ...(ordering ? { context: { "shared-fixture": { basis: "" } } } : {}),
          jobs: [{ id: "shared-fixture", kind: lists ? "sync_lists" : ordering ? "unstar_repo" : "star_repo", target: lists ? "global" : target,
            enqueuedAt: now, attempts: 0, status: "pending" }],
        }));
      }
      const isStalePage = location.search.includes("stale") || location.search.includes("older-delete");
      const state = {
        __asterismEnvelope: 1, revision: (stale && !isStalePage) || (ordering && isStalePage) ? 1000 : 1, savedAt: Date.now() + ((stale && !isStalePage) || (ordering && isStalePage) ? 3_600_000 : 0),
        state: { version: 2, demoSeed: false, config: { mode: "live", me: "fixture-account", uiLanguage: "en" },
          starCollections: lists ? collections : [],
          decisions: isStalePage ? {} : {
            [target]: { repo: target, decision: "keep", decidedAt: now },
            ...(ordering ? { [unrelated]: { repo: unrelated, decision: "keep", decidedAt: now } } : {}),
          } },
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
    }, { target, unrelated, lists, stale, ordering });
    const second = await context.newPage();
    try {
      await second.goto(stale ? "/?stale=1#settings-section-github" : "/#settings-section-github");
      const writes = () => calls.filter((call) => call.path === path);
      if (ordering) {
        await first.goto("/?older-delete=1#settings-section-github");
        await first.getByTestId("github-sync-queue-retry").click();
        const deletion = [{ method: "GET", path }, { method: "DELETE", path }];
        await expect.poll(writes).toEqual(deletion);
        const journal = () => second.evaluate(() => JSON.parse(localStorage.getItem("asterism:github-write-account:41")!));
        expect((await journal()).submitted).toEqual(["shared-fixture"]);
        // Publish a newer local Keep while GitHub is still holding the previous DELETE.
        await first.evaluate(({ target, unrelated }) => {
          const journalKey = "asterism:github-write-account:41";
          const stored = JSON.parse(localStorage.getItem(journalKey)!);
          const intent = `star_repo:${JSON.stringify({ stamp: `${Date.now()}-fixture-newer` })}`;
          stored.jobs.push({ id: "newer-keep", kind: "star_repo", target,
            enqueuedAt: new Date().toISOString(), attempts: 0, status: "pending" });
          stored.jobs.push({ id: "unrelated-keep", kind: "star_repo", target: unrelated,
            enqueuedAt: new Date().toISOString(), attempts: 0, status: "pending" });
          stored.intents = { ...stored.intents, "newer-keep": intent };
          localStorage.setItem(`asterism:github-write-intent:star:${target}`, intent);
          localStorage.setItem(journalKey, JSON.stringify(stored));
        }, { target, unrelated });
        const retry = second.getByTestId("github-sync-queue-retry");
        await retry.click();
        await expect.poll(() => calls.filter(({ path }) => path === unrelatedPath).map(({ method }) => method)).toEqual(["GET", "PUT"]);
        expect(writes()).toEqual(deletion);
        expect((await journal()).jobs).toEqual(expect.arrayContaining([expect.objectContaining({ id: "newer-keep" })]));
        release();
        await expect.poll(writes).toEqual([...deletion, { method: "GET", path }, { method: "PUT", path }]);
        await expect(second.getByTestId("github-sync-queue-status")).toHaveCount(0);
        expect(starred).toBe(true);
        expect((await journal()).jobs).toEqual([]);
        return;
      }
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
const focusRepo = "fixture-owner/fixture-repo";
const focusStar = "/user/starred/" + focusRepo;
const focusJournal = "asterism:github-write-account:41";

test.describe("Settings star recovery on a touch viewport", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("repairs a blocked Keep without offering Undo and restores focus on dismissal", async ({ context, page, baseURL }) => {
    await context.route("**/*", (route) => new URL(route.request().url()).origin === baseURL
      ? route.continue() : route.abort());
    const calls: string[] = [];
    await page.exposeBinding("settingsRecoveryGithub", (_source, req: {
      url: string; method: string; headers?: Record<string, string>;
    }) => {
      const url = new URL(req.url);
      expect(url.origin).toBe("https://api.github.com");
      expect(req.headers?.Authorization).toBe("Bearer fixture-recovery-token");
      if (url.pathname === "/user") {
        return { status: 200, headers: {}, text: '{"id":41,"login":"fixture-account"}' };
      }
      if (url.pathname !== focusStar) return { status: 200, headers: {}, text: "[]" };
      calls.push(req.method);
      return { status: req.method === "GET" ? 404 : 204, headers: {}, text: "" };
    });
    await page.addInitScript(({ target, journal }) => {
      const decidedAt = new Date().toISOString();
      const actionId = "fixture-existing-keep";
      const basis = JSON.stringify(["keep", decidedAt, actionId]);
      const intent = "star_repo:" + JSON.stringify({ stamp: "fixture-current", basis, retained: "fixture-first" });
      const job = {
        id: "fixture-queued-keep", kind: "star_repo", target, enqueuedAt: decidedAt, attempts: 0, status: "pending",
      };
      const stateKey = "test:settings-recovery-state";
      localStorage.setItem("asterism:github-write-permissions:41", JSON.stringify({ revision: 1, star: true }));
      localStorage.setItem("asterism:github-write-intent:star:" + target, JSON.stringify({ intent, decision: basis }));
      localStorage.setItem(journal, JSON.stringify({
        jobs: [job], intents: { [job.id]: intent },
        context: { [job.id]: { basis, grant: "earlier-grant", session: "earlier-session" } },
        restAttempts: { ["star:" + target]: { method: "DELETE", stamp: "fixture-unanswered-delete" } },
      }));
      localStorage.setItem(stateKey, JSON.stringify({
        __asterismEnvelope: 1, revision: 1, savedAt: Date.now(),
        state: {
          version: 2, demoSeed: false, config: { mode: "live", me: "fixture-account", uiLanguage: "en" },
          decisions: { [target]: { repo: target, decision: "keep", decidedAt, actionId, note: "Fixture note", tags: ["fixture"] } },
        },
      }));
      const bridge = window as unknown as { settingsRecoveryGithub: (request: unknown) => Promise<unknown> };
      Object.assign(window, {
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
        __TAURI_INTERNALS__: {
          transformCallback: () => 0,
          invoke: (cmd: string, args: Record<string, unknown> = {}) => {
            if (cmd === "desktop_bootstrap") return { available: true, hasGithubToken: false };
            if (cmd === "secret_get") return args.key === "github_token" ? "fixture-recovery-token" : "";
            if (cmd === "storage_load_state") return JSON.parse(localStorage.getItem(stateKey)!);
            if (cmd === "storage_save_state") localStorage.setItem(stateKey, JSON.stringify(args.value));
            if (cmd === "desktop_http_request") return bridge.settingsRecoveryGithub(args.req);
            return null;
          },
        },
      });
    }, { target: focusRepo, journal: focusJournal });

    await page.goto("/#settings-section-github");
    const retry = page.getByTestId("github-sync-queue-retry-failed");
    const toast = page.getByTestId("toast-region");
    const recover = toast.getByRole("button", { name: "Save to Library again" });
    const dismiss = toast.getByRole("button", { name: "Dismiss notification" });
    await retry.tap();
    await expect(recover).toBeVisible();
    expect(calls).toEqual([]);
    await dismiss.focus();
    await dismiss.press("Enter");
    await expect(retry).toBeFocused();

    await retry.tap();
    await recover.tap();
    await expect(toast).toHaveAttribute("role", "status");
    await expect(toast).toContainText("Starred on GitHub");
    await expect(toast.getByRole("button", { name: "Undo" })).toHaveCount(0);
    await expect(page.getByTestId("github-sync-queue-status")).toHaveCount(0);
    expect(calls).toEqual(["GET", "PUT"]);
    await expect.poll(() => page.evaluate((repo) => {
      const saved = JSON.parse(localStorage.getItem("test:settings-recovery-state")!);
      return (saved.state ?? saved).decisions[repo];
    }, focusRepo)).toMatchObject({ decision: "keep", note: "Fixture note", tags: ["fixture"] });

    await dismiss.focus();
    await dismiss.press("Enter");
    await expect(page.getByTestId("github-stars-sync-now")).toBeFocused();
    expect(calls).toEqual(["GET", "PUT"]);
  });
});

for (const scenario of [
  "skip-undo", "keep-undo", "skipped-reply", "intermediate-skip",
  "reload-get", "reload-put", "refused-put", "ordinary-lost", "uncertain-replacement", "uncertain-renewed-permission",
] as const) {
  test(`Focus triage preserves the current Keep across ${scenario}`, async ({ context, page, baseURL }) => {
    await context.route("**/*", (route) => new URL(route.request().url()).origin === baseURL
      ? route.continue() : route.abort());
    const calls: string[] = [];
    const skip = scenario === "skip-undo" || scenario === "skipped-reply" || scenario === "intermediate-skip";
    const undo = skip || scenario === "keep-undo";
    const uncertainReplacement = scenario === "uncertain-replacement" || scenario === "uncertain-renewed-permission";
    let phase = "original";
    let starred = false;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const response = (status: number, text = "") => ({ status, headers: {}, text });
    await context.exposeBinding("focusGithub", async (_source, req: {
      url: string; method: string; headers?: Record<string, string>;
    }) => {
      const url = new URL(req.url);
      expect(url.origin).toBe("https://api.github.com");
      expect(req.headers?.Authorization).toBe("Bearer fixture-focus-token");
      if (url.pathname === "/user") return response(200, '{"id":41,"login":"fixture-account"}');
      if (url.pathname !== focusStar) {
        expect(req.method).toBe("GET");
        return response(200, "[]");
      }
      calls.push(phase + ":" + req.method);
      if (undo && phase === "original" && req.method === "GET") await held;
      if (!undo && phase === "original" && req.method === "PUT") {
        return response(scenario === "ordinary-lost" || uncertainReplacement ? 502 : 503);
      }
      if (phase === "replacement") {
        if (scenario === "reload-get" && req.method === "GET") { await held; return response(404); }
        if (scenario === "reload-put" && req.method === "PUT") { await held; return response(502); }
        if (scenario === "refused-put" && req.method === "PUT") return response(404);
        if (uncertainReplacement && req.method === "PUT") return response(503);
      }
      if (req.method === "PUT") starred = true;
      return response(starred ? 204 : 404);
    });
    await context.addInitScript((target) => {
      const storeKey = "test:focus-state";
      if (!localStorage.getItem(storeKey)) {
        const time = Date.now();
        const now = new Date(time).toISOString();
        const repos = [target, "fixture-owner/second", "fixture-owner/third"];
        const people = ["fixture-one", "fixture-two", "fixture-three"];
        localStorage.setItem("asterism:github-write-permissions:41", JSON.stringify({ revision: 1, star: true }));
        localStorage.setItem(storeKey, JSON.stringify({
          __asterismEnvelope: 1, revision: 1, savedAt: time,
          state: {
            version: 2, demoSeed: false,
            config: {
              mode: "live", me: "fixture-account", uiLanguage: "en",
              tastemakers: people.map((login) => ({ login, note: "", weight: 1 })),
            },
            repos: Object.fromEntries(repos.map((fullName) => [fullName, {
              fullName, description: "Synthetic Focus repo", language: "TypeScript", stars: 5,
              topics: [], createdAt: now, pushedAt: now, htmlUrl: "https://github.com/" + fullName,
            }])),
            decisions: {},
            events: repos.flatMap((repo, index) => people.map((login) => ({
              login, repo, starredAt: new Date(time - index * 60_000).toISOString(), starsWhenSeen: 5,
            }))),
          },
        }));
      }
      const bridge = window as unknown as { focusGithub: (request: unknown) => Promise<unknown> };
      Object.assign(window, {
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
        __TAURI_INTERNALS__: {
          transformCallback: () => 0,
          invoke: (cmd: string, args: Record<string, unknown> = {}) => {
            if (cmd === "desktop_bootstrap") return { available: true, hasGithubToken: false };
            if (cmd === "secret_get") return args.key === "github_token" ? "fixture-focus-token" : "";
            if (cmd === "storage_load_state") return JSON.parse(localStorage.getItem(storeKey)!);
            if (cmd === "storage_save_state") localStorage.setItem(storeKey, JSON.stringify(args.value));
            if (cmd === "desktop_http_request") return bridge.focusGithub(args.req);
            return null;
          },
        },
      });
    }, focusRepo);

    const state = () => page.evaluate(({ target, journal }) => {
      const data = JSON.parse(localStorage.getItem("test:focus-state")!);
      const saved = JSON.parse(localStorage.getItem(journal) ?? "{}");
      const decision = (data.state ?? data).decisions[target];
      return {
        decision: decision?.decision, actionId: decision?.actionId,
        jobs: (saved.jobs ?? []).map((job: { id: string }) => job.id),
        uncertain: !!saved.restAttempts?.["star:" + target],
      };
    }, { target: focusRepo, journal: focusJournal });
    const verifyUncertain = async (sent: string[], job: { jobs: string[]; actionId?: string }) => {
      const retry = page.getByTestId("github-sync-queue-retry-failed");
      await retry.click();
      await expect.poll(() => calls).toEqual([...sent, "retry:GET"]);
      await expect(page.getByText("The star is awaiting confirmation.", { exact: false })).toBeVisible();
      expect(starred).toBe(false);
      expect(await state()).toMatchObject({ jobs: job.jobs, actionId: job.actionId, uncertain: true });
      // Fake the delayed effect of the original request. Verification may settle it.
      starred = true;
      await retry.click();
      await expect.poll(() => calls).toEqual([...sent, "retry:GET", "retry:GET"]);
    };
    await page.goto("/");
    const focus = page.getByRole("dialog", { name: "Focus triage" });
    const originalCard = focus.locator(`[data-testid="zen-card"][data-repo="${focusRepo}"]`);
    try {
      await expect(page.getByRole("button", { name: `Save: ${focusRepo}` })).toBeVisible();
      await page.keyboard.press("f");
      await expect(originalCard).toBeVisible();
      await page.keyboard.press("s");
      await expect.poll(async () => (await state()).decision).toBe("keep");
      const first = (await state()).actionId;
      let firstJob: string | undefined;
      if (scenario === "ordinary-lost") {
        const sent = ["original:GET", "original:PUT"];
        await expect.poll(async () => (await state()).jobs.length).toBe(1);
        const saved = await state();
        expect(saved.uncertain).toBe(true);
        expect(calls).toEqual(sent);
        phase = "retry";
        await page.goto("/?restarted=1#settings-section-github");
        await expect(page.getByTestId("github-sync-queue-retry")).toHaveCount(0);
        await verifyUncertain(sent, saved);
        await expect.poll(async () => (await state()).jobs).toEqual([]);
        expect(await state()).toMatchObject({ decision: "keep", actionId: first, uncertain: false });
        return;
      }
      if (undo) {
        await expect.poll(() => calls).toEqual(["original:GET"]);
      } else {
        await expect.poll(async () => (await state()).jobs.length).toBe(1);
        firstJob = (await state()).jobs[0];
        phase = "replacement";
      }
      await page.keyboard.press("k");
      await expect(originalCard).toBeVisible();
      await page.keyboard.press(skip ? "x" : "s");
      await expect.poll(async () => (await state()).actionId).not.toBe(first);
      expect((await state()).decision).toBe(skip ? "skip" : "keep");
      if (undo) {
        if (scenario === "intermediate-skip") {
          const skipped = (await state()).actionId;
          await page.keyboard.press("k");
          await expect(originalCard).toBeVisible();
          await page.keyboard.press("s");
          await expect.poll(async () => (await state()).decision).toBe("keep");
          await page.keyboard.press("z");
          await expect.poll(async () => (await state()).actionId).toBe(skipped);
          expect(calls).toEqual(["original:GET"]);
        }
        if (scenario === "skipped-reply") {
          release();
          await expect.poll(() => page.evaluate(async (target) =>
            (await navigator.locks.query()).held?.some(({ name }) => name === `asterism:github-write-account:41:star:${target}`),
          focusRepo)).toBe(false);
          expect(calls).toEqual(["original:GET"]);
          expect((await state()).jobs).toEqual([]);
        }
        await page.keyboard.press("z");
        await expect.poll(async () => (await state()).actionId).toBe(first);
        release();
        await expect.poll(() => calls).toEqual(scenario === "skipped-reply"
          ? ["original:GET", "original:GET", "original:PUT"]
          : ["original:GET", "original:PUT"]);
      } else {
        const replacement = scenario === "reload-get" ? ["replacement:GET"] : ["replacement:GET", "replacement:PUT"];
        await expect.poll(() => calls).toEqual(["original:GET", "original:PUT", ...replacement]);
        if (scenario === "refused-put") await expect.poll(async () => (await state()).uncertain).toBe(false);
        if (uncertainReplacement) {
          await expect.poll(async () => {
            const { jobs } = await state();
            return jobs.length === 1 && jobs[0] !== firstJob;
          }).toBe(true);
        }
        const saved = await state();
        expect(saved.jobs).toHaveLength(1);
        if (scenario === "reload-put" || uncertainReplacement) expect(saved.uncertain).toBe(true);
        if (uncertainReplacement) {
          await page.keyboard.press("z");
          await expect.poll(async () => (await state()).actionId).toBe(first);
        }
        phase = "retry";
        if (scenario === "refused-put") {
          await page.keyboard.press("Escape");
          await expect(focus).toBeHidden();
          await page.getByTestId("nav-settings").click();
        } else {
          await page.goto("/?restarted=1#settings-section-github");
        }
        release();
        if (scenario === "reload-put" || uncertainReplacement) {
          const sent = ["original:GET", "original:PUT", ...replacement];
          const actionId = uncertainReplacement ? first : saved.actionId;
          if (scenario === "uncertain-renewed-permission") {
            const manage = page.getByTestId("settings-github-form-toggle");
            const star = page.getByTestId("github-star-sync-switch");
            const retry = page.getByTestId("github-sync-queue-retry-failed");
            await expect(manage).toBeVisible();
            if (await manage.getAttribute("aria-expanded") === "false") await manage.click();
            await expect(star).toBeVisible();
            await expect(star).toBeChecked();
            await star.click();
            await expect(star).not.toBeChecked();
            await retry.click();
            await expect(retry).toBeEnabled();
            expect(calls).toEqual(sent);
            expect((await state()).jobs).toEqual(saved.jobs);
            await star.click();
            await expect(star).toBeChecked();
            await page.reload();
            await expect(star).toBeChecked();
          }
          if (uncertainReplacement) {
            const sync = page.getByTestId("github-stars-sync-now");
            await sync.click();
            await expect(sync).toBeEnabled();
            expect(calls).toEqual(sent);
            expect((await state()).jobs).toEqual(saved.jobs);
          }
          await verifyUncertain(sent, { jobs: saved.jobs, actionId });
        } else {
          await page.getByTestId("github-sync-queue-retry").click();
          await expect.poll(() => calls).toEqual(["original:GET", "original:PUT", ...replacement, "retry:GET", "retry:PUT"]);
        }
        expect((await state()).actionId).toBe(uncertainReplacement ? first : saved.actionId);
      }
      await expect.poll(async () => (await state()).jobs).toEqual([]);
      expect(await state()).toMatchObject({ decision: "keep", uncertain: false });
      expect(starred).toBe(true);
    } finally { release(); }
  });
}
