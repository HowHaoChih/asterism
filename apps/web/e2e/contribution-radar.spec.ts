import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The Contribution Radar on the demo snapshot and on a small live library; GitHub is mocked. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const issue = (repo: string, number: number, title: string, labels: string[], patch: object = {}) => ({
  html_url: `https://github.com/${repo}/issues/${number}`,
  title,
  labels: labels.map((name) => ({ name })),
  state: "open",
  comments: 2,
  created_at: daysAgo(30),
  updated_at: daysAgo(3),
  user: { login: "octocat" },
  ...patch,
});
const LONG = "o".repeat(39);
const ISSUES = [
  issue("acme/engine", 12, "Explain the install steps", ["good first issue", "documentation"]),
  issue("acme/engine", 13, `${"Unbreakable".repeat(16)}`, ["help wanted", "l".repeat(50)], { updated_at: daysAgo(60) }),
  issue(`${LONG}/${"r".repeat(100)}`, 999_999_999, "<img src=x onerror=alert(1)> **not markup**", ["good first issue"], {
    assignees: [{ login: "ada" }],
  }),
];

interface Traffic {
  /** Requests that tried to leave the machine. */
  outside: string[];
  /** GitHub requests that went through the local bridge. */
  proxied: Array<{ url: string; auth?: { kind: string } }>;
}

/** `search` answers the requests to the GitHub search; without it there is no connection. */
async function guard(page: Page, search?: (url: URL) => { status: number; body: unknown }): Promise<Traffic> {
  const traffic: Traffic = { outside: [], proxied: [] };
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) {
      traffic.outside.push(url);
      return route.abort();
    }
    if (pathname === "/api/local/bootstrap") {
      return route.fulfill({ json: search ? { available: true, hasGithubToken: true } : { available: false } });
    }
    if (pathname === "/api/local/proxy" && search) {
      const sent = route.request().postDataJSON() as Traffic["proxied"][number];
      const target = new URL(sent.url);
      if (!target.pathname.startsWith("/search/")) {
        return route.fulfill({ json: { status: 500, headers: {}, text: "" } });
      }
      traffic.proxied.push(sent);
      const { status, body } = search(target);
      return route.fulfill({ json: { status, headers: {}, text: JSON.stringify(body) } });
    }
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
  return traffic;
}

/** A live library with one starred project, stored before the app starts. */
async function seedLive(page: Page, uiLanguage: string) {
  const state = {
    demoSeed: false,
    config: { mode: "live", me: "reader", uiLanguage, tastemakers: [{ login: "ada", note: "", weight: 1 }] },
    repos: {
      "acme/engine": {
        fullName: "acme/engine",
        description: "An engine",
        language: "Rust",
        stars: 900,
        topics: ["cli"],
        createdAt: daysAgo(900),
        pushedAt: daysAgo(1),
        archived: false,
        htmlUrl: "https://github.com/acme/engine",
      },
    },
    events: [
      { login: "reader", repo: "acme/engine", starredAt: daysAgo(9), starsWhenSeen: 900 },
      { login: "ada", repo: "acme/engine", starredAt: daysAgo(8), starsWhenSeen: 900 },
    ],
    decisions: {},
  };
  await page.addInitScript(
    (json) => localStorage.setItem("asterism_v2_state_fallback", json),
    JSON.stringify(state),
  );
}

/** Neither the page nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page, where: string) {
  await settle(page);
  const wide = await page.evaluate(() => {
    const root = document.documentElement;
    const dialog = document.querySelector('[data-testid="contribution-radar-dialog"]');
    const inside = dialog ? [dialog, ...dialog.querySelectorAll("*")] : [];
    return {
      page: root.scrollWidth - root.clientWidth,
      scrollers: inside
        .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollWidth > el.clientWidth)
        .map((el) => el.outerHTML.slice(0, 120)),
      blocks: [...inside, ...document.querySelectorAll('[data-testid="open-contribution-radar"]')]
        .filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return !el.closest(".sr-only, option") && (left < -0.5 || right > root.clientWidth + 0.5);
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide, where).toEqual({ page: 0, scrollers: [], blocks: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`pasted issues are filtered and exported in a ${width}px ${theme} window`, async ({ page, context }) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (err) => pageErrors.push(String(err)));
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
      const traffic = await guard(page);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expectFits(page, "explore");

      // By keyboard only. A phone keeps the tools behind "more".
      if (width < 768) await page.getByTestId("explore-more-button").press("Enter");
      const opener = page.getByTestId("open-contribution-radar");
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "貢獻雷達" });
      await expect(dialog.getByTestId("contribution-radar-blocked")).toContainText("展示模式");
      await expect(dialog.getByTestId("contribution-radar-scan")).toHaveCount(0);
      await expectFits(page, "demo");

      const paste = dialog.getByTestId("contribution-radar-paste");
      await paste.fill("{");
      await dialog.getByTestId("contribution-radar-read").press("Enter");
      await expect(dialog.getByRole("alert")).toHaveText("這不是有效的 JSON。");
      await expectFits(page, "problem");
      await dialog.getByTestId("contribution-radar-example").click();
      await dialog.getByTestId("contribution-radar-read").click();
      await expect(dialog.getByTestId("contribution-radar-item")).toHaveCount(3);

      await dialog.getByTestId("contribution-radar-paste-toggle").click();
      await paste.fill(JSON.stringify({ items: ISSUES }));
      await dialog.getByTestId("contribution-radar-read").click();
      const items = dialog.getByTestId("contribution-radar-item");
      await expect(items).toHaveCount(3);
      await expect(dialog.getByTestId("contribution-radar-status")).toHaveText("2 個專案中有 3 個議題");
      await expect(dialog.locator("img")).toHaveCount(0);
      await expectFits(page, "issues");

      const available = dialog.getByTestId("contribution-radar-available");
      await available.focus();
      await page.keyboard.press("Space");
      await expect(available).toHaveAttribute("aria-pressed", "true");
      await expect(items).toHaveCount(2);
      await dialog.getByTestId("contribution-radar-period-month").click();
      await expect(items).toHaveCount(1);
      await expect(items.getByRole("link")).toHaveAttribute("href", "https://github.com/acme/engine/issues/12");
      await dialog.getByTestId("contribution-radar-label-helpWanted").click();
      await expect(dialog.getByTestId("contribution-radar-no-match")).toBeVisible();
      await expectFits(page, "no match");
      await dialog.getByTestId("contribution-radar-clear").press("Enter");
      await expect(items).toHaveCount(3);
      await expect(dialog.getByTestId("contribution-radar-label-all")).toBeFocused();

      // The file holds the bytes that were copied.
      await dialog.getByTestId("contribution-radar-copy").click();
      await expect(dialog.getByTestId("contribution-radar-export-status")).toHaveText("已複製");
      const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
      expect(copied).toContain("https://github.com/acme/engine/issues/12");
      expect(copied).not.toContain("octocat");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        dialog.getByTestId("contribution-radar-download").click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/^asterism-contribution-radar-\d{4}-\d{2}-\d{2}\.md$/);
      expect(await readFile(await download.path(), "utf8")).toBe(copied);

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(pageErrors, "the page must not throw").toEqual([]);
      expect(traffic.outside.filter((url) => url.includes("api.github.com"))).toEqual([]);
    });
  }
}

for (const [locale, title] of [
  ["zh-TW", "貢獻雷達"],
  ["zh-CN", "贡献雷达"],
  ["en", "Contribution Radar"],
  ["ja", "貢献レーダー"],
  ["ko", "기여 레이더"],
] as const) {
  test(`a connected library is searched in ${locale}`, async ({ page }) => {
    let limited = false;
    const traffic = await guard(page, (url) => {
      if (limited) return { status: 429, body: { message: "API rate limit exceeded" } };
      if (url.pathname === "/search/repositories") {
        return { status: 200, body: { total_count: 1, items: [{ full_name: "acme/engine", language: "Rust" }] } };
      }
      return { status: 200, body: { total_count: 400, items: ISSUES } };
    });
    await seedLive(page, locale);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByTestId("explore-more-button").click();
    const opener = page.getByTestId("open-contribution-radar");
    await expect(opener).toHaveText(title);
    await expectFits(page, "explore");
    await opener.click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog.getByTestId("contribution-radar-ready")).toBeVisible();
    await expectFits(page, "ready");

    // The starred project only; the bridge adds the token, so the page never sees one.
    const scan = dialog.getByTestId("contribution-radar-scan");
    await scan.click();
    await expect(dialog.getByTestId("contribution-radar-item")).toHaveCount(2);
    expect(traffic.proxied).toHaveLength(1);
    const [sent] = traffic.proxied;
    expect(new URL(sent!.url).origin).toBe("https://api.github.com");
    expect(new URL(sent!.url).searchParams.get("q")).toMatch(/label:"good first issue".* repo:acme\/engine$/);
    expect(sent!.auth).toEqual({ kind: "github" });
    await expect(dialog.getByTestId("contribution-radar-notes")).toBeVisible();
    await expectFits(page, "starred");

    // Everybody's projects.
    await dialog.getByTestId("contribution-radar-starred").click();
    await dialog.getByTestId("contribution-radar-language").selectOption("Rust");
    await dialog.getByTestId("contribution-radar-topic").fill("cli");
    await expect(dialog.getByTestId("contribution-radar-scope-changed")).toBeVisible();
    await expectFits(page, "changed scope");
    await scan.click();
    await expect(dialog.getByTestId("contribution-radar-item")).toHaveCount(2);
    expect(new URL(traffic.proxied[1]!.url).searchParams.get("q")).toContain('language:"Rust" topic:cli');

    limited = true;
    await scan.click();
    await expect(dialog.getByRole("alert")).toHaveAttribute("data-kind", "rateLimited");
    await expectFits(page, "rate limit");
    await dialog.getByTestId("contribution-radar-use-paste").click();
    await expect(dialog.getByTestId("contribution-radar-paste")).toBeFocused();
    await expectFits(page, "paste");
    expect(traffic.outside.filter((url) => url.includes("api.github.com"))).toEqual([]);
  });
}
