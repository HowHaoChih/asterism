import { expect, test, type Page } from "@playwright/test";

const TOKEN = "gho_auto_discover_fixture";
const FILE = "asterism-sync-v1.json";
const ONE = "11111111111111111111111111111111";
const TWO = "22222222222222222222222222222222";
const t = (id: string, updatedAt: string, isPublic: boolean, hasFile = true) => ({
  id, public: isPublic, description: `sync ${id.slice(0, 4)}`, created_at: "2026-01-01T00:00:00Z",
  updated_at: updatedAt, files: hasFile ? { [FILE]: { filename: FILE } } : { "other.json": { filename: "other.json" } },
});

async function nativeApp(page: Page, options: { oauth?: boolean; injected?: boolean; gists?: object[]; theme?: "light" | "dark" }) {
  const { oauth = false, injected = false, gists = [], theme = "light" } = options;
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return ["127.0.0.1", "localhost", "[::1]"].includes(host) ? route.continue() : route.abort();
  });
  await page.addInitScript(({ oauth, injected, gists, theme, token }) => {
    localStorage.setItem("asterism_theme", theme);
    localStorage.setItem("asterism_ui_language", "en");
    let nativeToken = oauth || injected ? "" : token;
    let polls = 0;
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => 0,
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          const req = args.req as { url?: string; auth?: { kind?: string }; headers?: Record<string, string>; body?: string } | undefined;
          if (command === "desktop_bootstrap") return { available: true, hasGithubToken: !oauth };
          if (command === "secret_get") return args.key === "github_token" ? nativeToken : "";
          if (command === "secret_set" && args.key === "github_token") {
            nativeToken = String(args.value);
            return null;
          }
          if (command === "desktop_http_request" && req?.url) {
            const response = (body: unknown) => ({ status: 200, headers: {}, text: JSON.stringify(body) });
            if (req.url.endsWith("/login/device/code")) return response({ device_code: "device", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", interval: 1, expires_in: 90 });
            if (req.url.endsWith("/login/oauth/access_token")) {
              polls += 1;
              return response({ access_token: token, token_type: "bearer", scope: "read:user,gist" });
            }
            if (req.url === "https://api.github.com/user") return response({ login: "sync-reader" });
            if (req.url.startsWith("https://api.github.com/gists?per_page=100")) {
              if (injected && (req.auth?.kind !== "github" || new Headers(req.headers).has("authorization"))) {
                return { status: 401, headers: {}, text: "{}" };
              }
              return response(gists);
            }
            if (req.url.startsWith("https://api.github.com/gists/")) {
              sessionStorage.setItem("test:gist-pull", "true");
              return response({
              id: req.url.split("/").pop(), public: false, updated_at: "2026-01-01T00:00:00Z",
              files: { ["asterism-sync-v1.json"]: { content: JSON.stringify({ schemaVersion: 1, updatedAt: "2026-01-01T00:00:00Z", tastemakers: [], removedTastemakers: [], excludedTastemakers: [], decisions: [], decisionAnnotations: [], tasteMemory: { summary: "", preferences: [], updatedAt: "2026-01-01T00:00:00Z" }, collections: [], usageStatus: [] }) } },
              });
            }
          }
          return null;
        },
      },
    });
  }, { oauth, injected, gists, theme, token: TOKEN });
  await page.goto("/");
  await page.locator('[data-testid="nav-settings"]:visible, [data-testid="nav-settings-mobile"]:visible').first().click();
  if (page.viewportSize()!.width < 768) await page.getByTestId("settings-mobile-gist").click();
}

test("OAuth links one private sync Gist without pulling or pushing local data", async ({ page }) => {
  const gists = [t("public", "2026-03-01T00:00:00Z", true), t("unrelated", "2026-02-01T00:00:00Z", false, false), t(ONE, "2026-01-01T00:00:00Z", false)];
  await nativeApp(page, { oauth: true, gists });
  const login = page.getByTestId("github-device-login");
  await login.getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(login.getByTestId("github-device-code")).toBeVisible();
  await expect(login.getByText("Existing sync Gist found", { exact: false })).toBeVisible();
  await expect(page.getByTestId("gist-studio-state")).toContainText(ONE);
  expect(await page.evaluate(() => sessionStorage.getItem("test:gist-pull"))).toBeNull();
});

test("shows multiple Gists newest first and applies the selected id", async ({ page }) => {
  const gists = [t(TWO, "2026-02-01T00:00:00Z", false), t(ONE, "2026-01-01T00:00:00Z", false)];
  await nativeApp(page, { injected: true, gists });
  const finder = page.getByRole("button", { name: "Find existing sync Gists" });
  await finder.click();
  const list = page.getByRole("list", { name: "Find existing sync Gists" });
  await expect(list.locator("li").first()).toContainText(TWO);
  await expect(list.locator("li").nth(1)).toContainText(ONE);
  await list.getByRole("button", { name: "Use this Gist" }).nth(1).click();
  await expect(page.getByTestId("gist-studio-state")).toContainText(ONE);
});

for (const width of [390, 1440]) {
  for (const theme of ["light", "dark"] as const) {
    test(`manual discovery fits ${width}px ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await nativeApp(page, { gists: [t(ONE, "2026-01-01T00:00:00Z", false)], theme });
      const finder = page.getByRole("button", { name: "Find existing sync Gists" });
      await expect(finder).toBeVisible();
      await expect(finder).toBeEnabled();
      expect(await finder.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      await finder.click();
      await expect(page.getByTestId("gist-studio-state")).toContainText(ONE);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    });
  }
}
