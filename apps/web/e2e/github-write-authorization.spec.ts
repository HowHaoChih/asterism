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
