import { expect, test, type Page } from "@playwright/test";

const token = "gho_mock_device_token";
type Outcome = "success" | "late-success" | "expired";

async function openGitHubSettings(page: Page, outcome: Outcome, theme = "light") {
  // The native stand-in intercepts IPC and the route guard denies all real GitHub traffic.
  const base = new URL(page.url() === "about:blank" ? "http://127.0.0.1" : page.url());
  await page.route("**/*", (route) => new URL(route.request().url()).hostname === base.hostname
    ? route.continue() : route.abort());
  await page.addInitScript(({ outcome, token, theme }) => {
    localStorage.setItem("asterism_theme", theme);
    let polls = 0;
    const set = (key: string, value: string) => sessionStorage.setItem(`test:github:${key}`, value);
    const get = (key: string) => sessionStorage.getItem(`test:github:${key}`) ?? "";
    const response = (body: unknown) => ({ status: 200, headers: {}, text: JSON.stringify(body) });
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => 0,
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          if (command === "desktop_bootstrap") return { available: true, hasGithubToken: true };
          if (command === "secret_get") return args.key === "github_token" ? get("token") : "";
          if (command === "secret_set" && args.key === "github_token") set("token", String(args.value));
          if (command === "desktop_open_external_url") set("opened", String(args.url));
          if (command === "desktop_http_request") {
            const req = args.req as { url: string; body?: string; auth?: unknown; headers?: Record<string, string> };
            const authorization = new Headers(req.headers).get("authorization");
            if (req.url.startsWith("https://github.com/login/")) {
              if (req.auth || authorization) throw new Error("OAuth request carried existing auth");
              const form = new URLSearchParams(req.body);
              if (form.has("client_secret")) throw new Error("OAuth request carried a client secret");
              set("client-id", form.get("client_id") ?? "");
              if (req.url.endsWith("/device/code")) return response({
                device_code: "test_device_secret",
                user_code: "ABCD-1234",
                verification_uri: "https://github.com/login/device",
                interval: 1,
                expires_in: 45,
              });
              set("polls", String(++polls));
              if (outcome === "expired") return response({ error: "expired_token" });
              if (outcome === "late-success") {
                await new Promise<void>((resolve) => {
                  window.addEventListener("test:release-oauth", () => resolve(), { once: true });
                });
              } else if (polls === 1) {
                return response({ error: "authorization_pending" });
              }
              return response({ access_token: token, token_type: "bearer", scope: "read:user,gist" });
            }
            if (req.url === "https://api.github.com/user") {
              if (authorization !== `Bearer ${token}`) throw new Error("Expected the new token");
              return response({ login: "mock-octocat", id: 1 });
            }
            if (outcome === "success" && req.url === "https://api.github.com/gists?per_page=100") {
              // Keep post-login discovery in flight so the two live regions overlap reliably.
              set("discovery-started", "yes");
              await new Promise<void>((resolve) => {
                window.addEventListener("test:release-gist-discovery", () => resolve(), { once: true });
              });
            }
            return response([]);
          }
          return null;
        },
      },
    });
  }, { outcome, token, theme });
  await page.goto("/");
  await page.locator('[data-testid="nav-settings"]:visible, [data-testid="nav-settings-mobile"]:visible').first().click();
  if (page.viewportSize()!.width < 768) {
    await page.getByTestId("settings-mobile-github").click();
    await expect(page.locator("#settings-github-pat")).toBeHidden();
  }
  return page.getByTestId("github-device-login");
}

const read = (page: Page, key: string) => page.evaluate((key) => sessionStorage.getItem(`test:github:${key}`), key);

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"]) {
    test(`device sign-in and sign-out at ${width}px in ${theme} mode`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 900 });
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const login = await openGitHubSettings(page, "success", theme);
      await expect(login).toBeVisible();
      expect(await read(page, "client-id")).toBeNull();
      await login.locator("summary").click();
      await login.getByLabel(/OAuth Client ID/).fill("testClientId");
      await login.getByRole("button", { name: "使用 GitHub 登入" }).click();
      await expect(login.getByTestId("github-device-code")).toHaveText("ABCD-1234");
      expect(await read(page, "client-id")).toBe("testClientId");
      await login.getByRole("button", { name: "複製驗證碼並開啟 GitHub" }).click();
      await expect.poll(() => read(page, "opened")).toBe("https://github.com/login/device");
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("ABCD-1234");
      await expect.poll(() => page.evaluate(() => {
        const section = document.querySelector<HTMLElement>('[data-testid="github-device-login"]')!;
        return Math.max(document.documentElement.scrollWidth - innerWidth, section.scrollWidth - section.clientWidth);
      })).toBeLessThanOrEqual(1);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const statuses = login.getByRole("status");
      const signOut = login.getByRole("button", { name: "登出", exact: true });
      await expect.poll(() => read(page, "discovery-started")).toBe("yes");
      await expect(statuses.filter({ hasText: /^已連線為 @mock-octocat$/ })).toBeVisible();
      // The search has a message of its own; the finished sign-in does not repeat itself.
      await expect(statuses).toHaveCount(1);
      await expect(login.getByTestId("gist-next-step")).toContainText("正在尋找你的同步資料");
      // Signing in is over, so it can be undone without waiting for the search.
      await expect(signOut).toBeEnabled();
      await page.evaluate(() => window.dispatchEvent(new Event("test:release-gist-discovery")));
      await expect(login.getByTestId("gist-next-step-action")).toBeVisible();
      await expect(statuses).toHaveText(["已連線為 @mock-octocat"]);
      expect(await read(page, "polls")).toBe("2");
      expect(await read(page, "token")).toBe(token);
      expect(await page.locator("body").innerText()).not.toContain(token);
      await signOut.click();
      await expect(login.getByRole("button", { name: "使用 GitHub 登入" })).toBeEnabled();
      expect(await read(page, "token")).toBe("");
    });
  }
}

test("shows expiry and lets the user start over", async ({ page }) => {
  const login = await openGitHubSettings(page, "expired");
  await login.getByRole("button", { name: "使用 GitHub 登入" }).click();
  await expect(login.getByTestId("github-device-code")).toBeVisible();
  await expect(login.getByRole("status")).toHaveText("驗證碼已過期，請重新登入以取得新驗證碼。");
  await expect(login.getByRole("button", { name: "使用 GitHub 登入" })).toBeEnabled();
  expect(await read(page, "token")).toBeNull();
});

test("cancels authorization and stops polling", async ({ page }) => {
  await page.clock.install();
  const login = await openGitHubSettings(page, "late-success");
  await login.getByRole("button", { name: "使用 GitHub 登入" }).click();
  await expect(login.getByTestId("github-device-code")).toBeVisible();
  // The fixture holds the first response, so polling cannot advance while CI waits here.
  await expect.poll(() => read(page, "polls")).toBe("1");

  await login.getByRole("button", { name: "取消登入" }).click();
  await expect(login.getByRole("status")).toHaveText("已取消登入。");
  await expect(login.getByTestId("github-device-code")).toHaveCount(0);

  // Let the in-flight native request return a valid token after cancellation.
  await page.evaluate(() => window.dispatchEvent(new Event("test:release-oauth")));
  await page.clock.runFor(46_000);
  expect(await read(page, "polls")).toBe("1");
  expect(await read(page, "token")).toBeNull();
  await expect(login.getByRole("status")).toHaveText("已取消登入。");
});
