import { test, expect } from "@playwright/test";

test("installed shell starts offline without caching authenticated requests", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const result = await page.evaluate(async () => {
    const names = await caches.keys();
    const cache = await caches.open(names.find((name) => name.startsWith("asterism-pwa:"))!);
    const keys = await cache.keys();
    return { asset: keys.find((key) => new URL(key.url).pathname.includes("/assets/") && key.url.endsWith(".js"))?.url, count: keys.length };
  });
  expect(result.count).toBeGreaterThan(1);
  expect(result.asset).toBeTruthy();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#root")).not.toBeEmpty();
  const authenticated = await page.evaluate(async (url) => {
    try { await fetch(url!, { headers: { Authorization: "Bearer private" } }); return true; }
    catch { return false; }
  }, result.asset);
  expect(authenticated).toBe(false);
});
