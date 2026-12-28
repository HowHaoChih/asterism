import { expect, test, type Locator, type Page } from "@playwright/test";

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const { hostname, pathname } = new URL(url);
    if (LOCAL_HOSTS.includes(hostname)) {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      if (!pathname.startsWith("/api/local/")) return route.continue();
    } else if (route.request().method() === "GET" && AVATAR_URL.test(url)) {
      return route.abort();
    }
    return route.abort();
  });
});

async function openLibrary(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await page.goto("/");
  const libraryNav = page.getByTestId(viewport.width < 768 ? "nav-library-mobile" : "nav-library");
  await expect(libraryNav).toBeVisible();
  await libraryNav.click();
  const opener = page.getByTestId(viewport.width < 768 ? "library-quick-capture" : "open-quick-capture");
  await opener.click();
  const names = ["one", "two", "three", "four", "five", "six"].map(
    (name) => `matrix-fixture-${name}/agent-skills`,
  );
  await page.getByTestId("quick-capture-input").fill(
    names.map((name) => `https://github.com/${name}`).join("\n"),
  );
  await expect(page.getByTestId("quick-capture-add")).toBeEnabled();
  await page.getByTestId("quick-capture-add").click();
  await expect(page.getByTestId("quick-capture")).toBeHidden();
  await page.evaluate(async (fullNames) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("asterism_v2", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const read = <T,>(key: string) =>
        new Promise<T | undefined>((resolve, reject) => {
          const request = db.transaction("state", "readonly").objectStore("state").get(key);
          request.onsuccess = () => resolve(request.result as T | undefined);
          request.onerror = () => reject(request.error);
        });
      const current = (await read<Record<string, unknown>>("section:repos")) ?? {};
      const additions = Object.fromEntries(
        fullNames.map((fullName, index) => [
          fullName,
          {
            fullName,
            description: "Agent skills and code agent automation tools for TypeScript projects",
            language: "TypeScript",
            stars: 100 + index,
            topics: ["agent-skills", "code-agent", "automation"],
            createdAt: "2024-01-01T00:00:00Z",
            pushedAt: "2026-12-01T00:00:00Z",
            archived: false,
            htmlUrl: `https://github.com/${fullName}`,
          },
        ]),
      );
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("state", "readwrite");
        tx.objectStore("state").put({ ...current, ...additions }, "section:repos");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, names);
  await page.reload();
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.getByTestId(viewport.width < 768 ? "nav-library-mobile" : "nav-library").click();
  await page.getByRole("tab", { name: /^相似工具/ }).click();
}

async function clickCompare(page: Page, count: number): Promise<void> {
  for (const cluster of await page.getByTestId("library-cluster").all()) {
    const expand = cluster.getByRole("button", { name: /再顯示/ });
    if ((await expand.count()) > 0) await expand.click();
    if ((await cluster.locator("li").count()) < count) continue;
    await cluster.getByRole("button", { name: "並排比較" }).click();
    return;
  }
  throw new Error(`No similar tools group has at least ${count} repositories`);
}

async function compareGroup(page: Page, count: 6): Promise<Locator> {
  const clusters = page.getByTestId("library-cluster");
  for (const cluster of await clusters.all()) {
    const expand = cluster.getByRole("button", { name: /再顯示/ });
    if ((await expand.count()) > 0) await expand.click();
    const members = await cluster.locator("li").count();
    if (members >= count) {
      await cluster.getByRole("button", { name: "並排比較" }).click();
      const dialog = page.getByTestId("library-compare-dialog");
      await expect(dialog.locator("thead th[scope=col]")).toHaveCount(Math.min(members, 6));
      if (members >= count) return dialog;
    }
  }
  throw new Error(`No similar tools group has at least ${count} repositories`);
}

async function comparePair(page: Page): Promise<Locator> {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  const mobile = (page.viewportSize()?.width ?? 1440) < 768;
  await page.getByTestId(mobile ? "nav-library-mobile" : "nav-library").click();
  const row = page.locator('li[data-testid^="library-"][data-repo]').first();
  const repo = (await row.getAttribute("data-repo")) ?? "";
  await row.locator(".library-row-name").click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toHaveAttribute("data-repo", repo);
  const similar = drawer.getByTestId("drawer-similar").locator("li[data-repo]").first();
  await expect(similar).toBeVisible();
  await similar.getByRole("button", { name: /並排比較/ }).click();
  const dialog = page.getByTestId("library-compare-dialog");
  await expect(dialog.locator("thead th[scope=col]")).toHaveCount(2);
  return dialog;
}

const viewports = [
  { width: 2560, height: 1440 },
  { width: 1440, height: 900 },
  { width: 1024, height: 640 },
  { width: 390, height: 844 },
] as const;

for (const viewport of viewports) {
  test(`matrix stays usable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await openLibrary(page, viewport);
    if (viewport.width < 640) {
      // A phone shows one repository after another instead of a table.
      await clickCompare(page, 6);
      const cards = page.getByTestId("compare-cards");
      await expect(cards.locator(":scope > li")).toHaveCount(6);
      await expect(cards.locator(":scope > li").first().locator("dt")).toHaveCount(5);
      expect(await cards.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      // One column: every card starts at the same edge, below the one before it.
      const boxes = await cards
        .locator(":scope > li")
        .evaluateAll((items) => items.map((item) => item.getBoundingClientRect()));
      expect(new Set(boxes.map((box) => Math.round(box.x))).size).toBe(1);
      for (let i = 1; i < boxes.length; i += 1) {
        expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height - 1);
      }
      // Every card has its values, and the most starred one, listed first, is marked as such.
      for (const value of await cards.locator("dd").allInnerTexts()) expect(value.trim()).not.toBe("");
      const stars = cards.getByTestId("compare-stars");
      await expect(stars).toHaveCount(6);
      for (const value of await stars.locator("dd").allInnerTexts()) expect(value).toMatch(/\d/);
      await expect(stars.first().locator(".badge-subtle")).toBeVisible();
      await expect(stars.locator(".badge-subtle")).toHaveCount(1);
      return;
    }
    const dialog = await compareGroup(page, 6);
    const region = dialog.getByRole("region");
    await expect(region).toHaveAttribute("tabindex", "0");
    await expect(region).toBeVisible();
    await expect(dialog.locator("thead th[scope=col]")).toHaveCount(6);
    await expect(dialog.locator("tbody th[scope=row]")).toHaveCount(5);
    await expect(dialog.locator("tbody tr:first-child td")).toHaveCount(6);

    const sticky = await region.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const top = el.querySelector("thead th:nth-child(2)")!.getBoundingClientRect();
      const left = el.querySelector("tbody th")!.getBoundingClientRect();
      const corner = el.querySelector("thead td:first-child")!.getBoundingClientRect();
      const scroll = el as HTMLElement;
      scroll.scrollTop = scroll.scrollHeight;
      scroll.scrollLeft = scroll.scrollWidth;
      return {
        beforeTop: top.top,
        beforeLeft: left.left,
        beforeCornerX: corner.left,
        regionTop: box.top,
        regionLeft: box.left,
        scrollTop: scroll.scrollTop,
        scrollLeft: scroll.scrollLeft,
        headerTop: el.querySelector("thead th:nth-child(2)")!.getBoundingClientRect().top,
        rowLeft: el.querySelector("tbody th")!.getBoundingClientRect().left,
        cornerX: el.querySelector("thead td:first-child")!.getBoundingClientRect().left,
        cornerZ: Number(getComputedStyle(el.querySelector("thead td:first-child")!).zIndex),
        headerZ: Number(getComputedStyle(el.querySelector("thead th:nth-child(2)")!).zIndex),
        rowZ: Number(getComputedStyle(el.querySelector("tbody th")!).zIndex),
        background: getComputedStyle(el.querySelector("thead td:first-child")!).backgroundColor,
      };
    });
    expect(sticky.scrollTop).toBeGreaterThan(0);
    expect(sticky.headerTop).toBeCloseTo(sticky.regionTop, 0);
    expect(sticky.rowLeft).toBeCloseTo(sticky.regionLeft, 0);
    expect(sticky.cornerX).toBeCloseTo(sticky.regionLeft, 0);
    expect(sticky.cornerZ).toBeGreaterThan(sticky.headerZ);
    expect(sticky.cornerZ).toBeGreaterThan(sticky.rowZ);
    expect(sticky.background).not.toBe("rgba(0, 0, 0, 0)");
    expect(sticky.beforeTop).toBeGreaterThanOrEqual(sticky.regionTop);
    expect(sticky.beforeLeft).toBeGreaterThanOrEqual(sticky.regionLeft);
    expect(sticky.beforeCornerX).toBeCloseTo(sticky.regionLeft, 0);
    if (viewport.width < 2100) expect(sticky.scrollLeft).toBeGreaterThan(0);
    else expect(sticky.scrollLeft).toBe(0);

    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    await region.focus();
    await expect(region).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(region).not.toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const twoColumnDialog = await comparePair(page);
    await expect(twoColumnDialog.locator("thead th[scope=col]")).toHaveCount(2);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth),
    ).toBe(false);
    if (viewport.width === 1440) {
      await page.setViewportSize({ width: 720, height: 450 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth),
      ).toBe(false);
    }
  });
}
