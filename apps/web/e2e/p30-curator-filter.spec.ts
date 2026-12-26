import { expect, test, type Page } from "@playwright/test";

/**
 * Explore filters driven from outside the page (a topic trend, a person chosen in the detail
 * drawer) replace the whole filter, while filters picked inside Explore still layer. Fully
 * offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

/** The same curator's two consensus picks in different languages. */
const CURATOR = "pirate";
const TS_REPO = "pithings/unkernel";
const CSHARP_REPO = "xbox/cli";

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (LOCAL_HOSTS.includes(hostname)) {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      if (!pathname.startsWith("/api/local/")) return route.continue();
    } else if (route.request().method() === "GET" && AVATAR_URL.test(url)) {
      return route.abort();
    }
    blockedExternal.push(url);
    return route.abort();
  });
});

test.afterEach(() => {
  expect(blockedExternal, "external requests must stay at zero").toEqual([]);
  expect(pageErrors, "the page must not throw").toEqual([]);
});

const rows = (page: Page) => page.getByTestId("repo-row");
const rowOf = (page: Page, repo: string) =>
  page.locator(`[data-testid="repo-row"][data-repo="${repo}"]`);
const repoName = (page: Page) => page.getByRole("searchbox");
const language = (page: Page) => page.getByLabel("篩選程式語言");
const curatorChip = (page: Page) => page.getByTestId("curator-filter");
const onlyNew = (page: Page) => page.getByTestId("only-new-toggle");

async function openApp(page: Page) {
  await page.goto("/");
  await expect(rows(page).first()).toBeVisible();
}

/** Reads the persisted demo state, as the persistence layer stores it. */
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

/** Marks one signal as new since the last sync, so the only-new filter can be turned on. */
async function markNewSignals(page: Page, repo: string) {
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
    { savedState: state, freshRepo: repo },
  );
  await page.reload();
  await expect(rows(page).first()).toBeVisible();
}

async function openDrawer(page: Page, repo: string) {
  const row = rowOf(page, repo);
  await expect(row).toBeVisible();
  await row.locator('[data-row-open="true"]').click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveAttribute("data-repo", repo);
  return drawer;
}

/** Picks a person in the drill-down drawer and asks Explore for that curator only. */
async function filterFromDrawer(page: Page, repo: string, curator: string) {
  const drawer = await openDrawer(page, repo);
  const person = drawer
    .getByTestId("drawer-starred-by")
    .getByRole("button", { name: new RegExp(`@${curator}(?![\\w-])`, "i") });
  await person.click();
  const card = drawer.getByTestId("curator-card");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("aria-label", new RegExp(`@${curator}`, "i"));
  await card.getByRole("button", { name: "僅看此伯樂推薦" }).click();
  await expect(page.getByTestId("triage-drawer")).toBeHidden();
}

async function openTasteMap(page: Page) {
  await page.getByTestId("nav-people").click();
  await page.getByRole("tab", { name: /^品味畫像/ }).click();
  await expect(page.getByTestId("taste-constellation")).toBeVisible();
}

/** Follows a topic from the taste constellation, which sends a topic request to Explore. */
async function openTopicFromTaste(page: Page, topic: string) {
  await openTasteMap(page);
  const node = page
    .getByTestId("taste-constellation")
    .locator(`.taste-map__node--topic[aria-label^="主題 ${topic},"]`);
  await node.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("nav-explore")).toHaveAttribute("aria-current", "page");
}

/** Follows a topic from the topic trends, which sends a topic or language request to Explore. */
async function openTrendTopic(page: Page, topic: string) {
  await openTasteMap(page);
  const trend = page.locator(`[data-testid="topic-trend-row"][data-topic="${topic}"]`);
  await expect(trend).toBeVisible();
  await trend.click();
  await expect(page.getByTestId("nav-explore")).toHaveAttribute("aria-current", "page");
}

test("a curator picked in the drawer clears the old query, language and only-new filters", async ({
  page,
}) => {
  await openApp(page);
  await markNewSignals(page, TS_REPO);

  // The date range is a global setting and must survive a navigation request.
  const thirtyDays = page
    .getByTestId("explore-toolbar")
    .getByRole("button", { name: "30 天", exact: true });
  await thirtyDays.click();
  await expect(thirtyDays).toHaveAttribute("aria-pressed", "true");
  await expect(rowOf(page, CSHARP_REPO)).toBeVisible();

  // Old filters that only match one of the curator's two picks.
  await repoName(page).fill("unkernel");
  await language(page).selectOption("TypeScript");
  await onlyNew(page).click();
  await expect(onlyNew(page)).toHaveAttribute("aria-pressed", "true");
  await expect(rows(page)).toHaveCount(1);
  await expect(rowOf(page, TS_REPO)).toBeVisible();

  await filterFromDrawer(page, TS_REPO, CURATOR);

  // Both of the curator's signals are visible, across languages, and only the person is left.
  await expect(rows(page)).toHaveCount(2);
  await expect(rowOf(page, TS_REPO)).toBeVisible();
  await expect(rowOf(page, CSHARP_REPO)).toBeVisible();
  await expect(repoName(page)).toHaveValue("");
  await expect(language(page)).toHaveValue("");
  await expect(onlyNew(page)).toHaveAttribute("aria-pressed", "false");
  await expect(curatorChip(page)).toContainText(`@${CURATOR}`);
  await expect(thirtyDays).toHaveAttribute("aria-pressed", "true");

  // The list keeps the quiet focus and J / K walk the filtered rows.
  const list = page.locator('ul[role="list"]');
  await expect(list).toBeFocused();
  const selected = page.locator('[data-testid="repo-row"][data-selected="true"]');
  await expect(selected).toHaveAttribute("data-repo", TS_REPO);
  await page.keyboard.press("j");
  await expect(selected).toHaveAttribute("data-repo", CSHARP_REPO);
  await expect(selected).toHaveAttribute("aria-posinset", "2");
  await page.keyboard.press("k");
  await expect(selected).toHaveAttribute("data-repo", TS_REPO);
  await expect(selected).toHaveAttribute("aria-posinset", "1");
});

test("topics and people replace each other quickly, and the last request wins", async ({
  page,
}) => {
  await openApp(page);

  // Manual filters that the topic request must replace.
  await repoName(page).fill("unkernel");
  await language(page).selectOption("TypeScript");
  await expect(rows(page)).toHaveCount(1);

  await openTopicFromTaste(page, "ai-agents");
  await expect(repoName(page)).toHaveValue("ai-agents");
  await expect(language(page)).toHaveValue("");
  await expect(curatorChip(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  await expect(rowOf(page, "stablyai/orca")).toBeVisible();
  await expect(rowOf(page, "vercel-labs/agent-desktop")).toBeVisible();

  // Straight into a person's drawer from the topic results: the topic query must not hide
  // the curator's other picks.
  await filterFromDrawer(page, "stablyai/orca", "antfu");
  await expect(repoName(page)).toHaveValue("");
  await expect(curatorChip(page)).toContainText("@antfu");
  await expect(rows(page)).toHaveCount(3);
  for (const repo of [
    "stablyai/orca",
    "made-in-common/sketch-svg-match",
    "made-in-common/img-auto-parallax",
  ]) {
    await expect(rowOf(page, repo)).toBeVisible();
  }

  // Quickly back to a language topic: the curator filter is replaced, not stacked.
  await openTrendTopic(page, "typescript");
  await expect(language(page)).toHaveValue("TypeScript");
  await expect(repoName(page)).toHaveValue("");
  await expect(curatorChip(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(5);

  // And straight into another person from that list.
  await filterFromDrawer(page, TS_REPO, CURATOR);
  await expect(curatorChip(page)).toContainText(`@${CURATOR}`);
  await expect(language(page)).toHaveValue("");
  await expect(repoName(page)).toHaveValue("");
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByRole("tab", { name: /^共識訊號/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // No stale topic retry takes over after the person was chosen.
  await page.waitForTimeout(300);
  await expect(page.getByTestId("nav-explore")).toHaveAttribute("aria-current", "page");
  await expect(curatorChip(page)).toContainText(`@${CURATOR}`);
  await expect(rows(page)).toHaveCount(2);
});

test("a topic whose rows live on the other tab still retries across tabs", async ({ page }) => {
  await openApp(page);
  await openTrendTopic(page, "python");

  await expect(language(page)).toHaveValue("Python");
  await expect(repoName(page)).toHaveValue("");
  await expect(curatorChip(page)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^獨家寶藏/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(rows(page)).toHaveCount(4);
  await page.waitForTimeout(200);
  await expect(page.getByRole("tab", { name: /^獨家寶藏/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(rows(page)).toHaveCount(4);
});

test("a curator with no signals in the active tab lands on the empty state", async ({ page }) => {
  await openApp(page);
  await page.getByTestId("nav-library").click();
  const libraryItem = page
    .locator('[data-repo="Leonxlnx/taste-skill"]')
    .filter({ has: page.locator(".library-row-name") });
  await expect(libraryItem).toBeVisible();
  await libraryItem.locator(".library-row-name").click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toBeVisible();

  const person = drawer
    .getByTestId("drawer-starred-by")
    .getByRole("button", { name: /@philschmid\b/i });
  await person.click();
  const card = drawer.getByTestId("curator-card");
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "僅看此伯樂推薦" }).click();
  await expect(drawer).toBeHidden();

  // The request comes from outside Explore and has no consensus rows: show the no-match state
  // under the curator filter alone.
  await expect(page.getByTestId("nav-explore")).toHaveAttribute("aria-current", "page");
  await expect(curatorChip(page)).toContainText("@philschmid");
  await expect(repoName(page)).toHaveValue("");
  await expect(language(page)).toHaveValue("");
  await expect(onlyNew(page)).toHaveAttribute("aria-pressed", "false");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("目前篩選條件下沒有符合的項目")).toBeVisible();

  // Taking the person filter off brings the unfiltered list back.
  await curatorChip(page).getByRole("button").click();
  await expect(curatorChip(page)).toHaveCount(0);
  await expect(rows(page).first()).toBeVisible();
});

test("a curator picked inside Explore still layers on top of manual filters", async ({ page }) => {
  await openApp(page);
  await repoName(page).fill("unkernel");
  await language(page).selectOption("TypeScript");
  await expect(rows(page)).toHaveCount(1);

  // The avatar stack of the row opens the same curator card, but inside Explore.
  await rowOf(page, TS_REPO).locator('[data-avatar="pirate"]').click();
  const card = page.getByTestId("curator-card");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("aria-label", /@pirate/i);
  await card.getByRole("button", { name: "僅看此伯樂推薦" }).click();
  await expect(card).toBeHidden();

  // The manual query and language stay in place: this is an in-page overlay, not navigation.
  await expect(rows(page)).toHaveCount(1);
  await expect(rowOf(page, TS_REPO)).toBeVisible();
  await expect(repoName(page)).toHaveValue("unkernel");
  await expect(language(page)).toHaveValue("TypeScript");
  await expect(curatorChip(page)).toContainText("@pirate");
  await expect(onlyNew(page)).toHaveAttribute("aria-pressed", "false");

  // Removing the person leaves the other manual filters untouched.
  await curatorChip(page).getByRole("button").click();
  await expect(curatorChip(page)).toHaveCount(0);
  await expect(repoName(page)).toHaveValue("unkernel");
  await expect(language(page)).toHaveValue("TypeScript");
  await expect(rows(page)).toHaveCount(1);
});
