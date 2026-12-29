import { expect, test, type Page } from "@playwright/test";
import { NativeGithub, syncContent } from "./support/nativeGithub";

const REVISION = "asterism:gist-credential-changed";
const GIST = "a".repeat(32);
const T1 = "2026-01-01T00:00:00.000Z";
const savedConfig = (page: Page) => page.evaluate(() => {
  const stored = JSON.parse(localStorage.getItem("test:native-state")!);
  return (stored.state ?? stored).config;
});

test("a credential rotation in another tab retires boot-time Gist consent before the old reply", async ({ page, context }) => {
  const github = new NativeGithub();
  github.accounts = { gho_reader_old: "reader", gho_reader_new: "reader" };
  github.accountIds = { gho_reader_old: 11, gho_reader_new: 11 };
  github.gists = [{ id: GIST, owner: "reader", ownerId: 11, updatedAt: T1, content: syncContent() }];
  let release!: () => void;
  const held = new Promise<{ status: number; headers: Record<string, string>; text: string }>((resolve) => {
    release = () => resolve({ status: 200, headers: {}, text: JSON.stringify({ login: "reader", id: 11 }) });
  });
  github.refuseAccount = (token) => token === "gho_reader_old" ? held : null;
  await github.install(page, {
    token: "gho_reader_old",
    locale: "en",
    state: {
      version: 2, demoSeed: false,
      config: {
        uiLanguage: "en", mode: "live", me: "reader", tastemakers: [], autoGistSync: true,
        gistSync: { gistId: GIST, ownerId: 11, writeVerified: true },
      },
      repos: {}, events: [], decisions: {},
    },
  });
  await page.clock.install();
  await page.goto("/");
  await expect.poll(() => github.accountChecks).toBe(1);

  const writer = await context.newPage();
  await writer.route("**/credential-writer", (route) => route.fulfill({ contentType: "text/html", body: "<title>Fake credential writer</title>" }));
  await writer.goto("/credential-writer");
  await writer.evaluate((key) => localStorage.setItem(key, "pending:rotated"), REVISION);
  // Only a real storage event in the first tab may release its boot while /user is held.
  await page.getByTestId("nav-settings").click();
  await expect(page.getByTestId("gist-auto-sync-switch")).toBeDisabled();
  expect(github.calls).toEqual([]);
  expect(github.accountChecks).toBe(1);
  release();
  await page.clock.runFor(1_000);
  await expect(page.getByTestId("gist-auto-sync-switch")).toBeDisabled();

  // The credential lands, but the old app state is still the only durable snapshot.
  await page.evaluate(() => sessionStorage.setItem("test:github-token", "gho_reader_new"));
  await writer.evaluate((key) => localStorage.setItem(key, "rotated"), REVISION);
  expect(await savedConfig(writer)).toMatchObject({
    autoGistSync: true, gistSync: { gistId: GIST, ownerId: 11, writeVerified: true },
  });
  await page.reload();
  await page.getByTestId("nav-settings").click();
  await expect(page.getByTestId("gist-auto-sync-switch")).toBeDisabled();
  await page.evaluate(() => {
    for (const name of ["focus", "online", "asterism:gist-auto-queue", "asterism:gist-auto-check"]) {
      window.dispatchEvent(new Event(name));
    }
  });
  await page.clock.runFor(30_000);
  expect(github.accountChecks).toBe(2);
  expect(github.calls).toEqual([]);
  expect(github.uploads).toEqual([]);
  await expect.poll(() => savedConfig(writer)).toMatchObject({
    autoGistSync: false, gistSync: { gistId: GIST, ownerId: 11, writeVerified: false, reviewRequired: true },
  });
});
