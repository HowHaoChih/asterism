import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * First-visit language detection and per-locale system fonts. Every test opens its own context,
 * because the suite default is zh-TW. Offline: only the dev server is reachable.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

const FIRST_VISITS = [
  { browserLocale: "en-US", lang: "en", heading: "Explore Signals" },
  { browserLocale: "ja-JP", lang: "ja", heading: "シグナル探索" },
  { browserLocale: "ko-KR", lang: "ko", heading: "시그널 탐색" },
  { browserLocale: "zh-CN", lang: "zh-CN", heading: "探索信号" },
  { browserLocale: "zh-TW", lang: "zh-TW", heading: "探索訊號" },
  { browserLocale: "fr-FR", lang: "en", heading: "Explore Signals" },
];

async function withPage(
  browser: Browser,
  locale: string,
  run: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext({ locale });
  try {
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    await page.route("**/*", (route) => {
      const { protocol, hostname, pathname } = new URL(route.request().url());
      if (protocol === "data:" || protocol === "blob:") return route.continue();
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      return LOCAL_HOSTS.includes(hostname) ? route.continue() : route.abort();
    });
    // Every value <html lang> and the title take, from the first byte on.
    await page.addInitScript(() => {
      const seen = { langs: [] as string[], titles: [] as string[] };
      (window as unknown as { __seen: typeof seen }).__seen = seen;
      const push = (list: string[], value: string) => {
        if (value && list[list.length - 1] !== value) list.push(value);
      };
      new MutationObserver(() => {
        push(seen.langs, document.documentElement?.lang ?? "");
        push(seen.titles, document.title);
      }).observe(document, { attributes: true, childList: true, characterData: true, subtree: true });
    });
    await run(page);
    expect(pageErrors, "the page must not throw").toEqual([]);
  } finally {
    await context.close();
  }
}

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

const seen = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __seen: { langs: string[]; titles: string[] } }).__seen,
  );

/** `config.uiLanguage` and `config.language` as written to IndexedDB. */
function savedLanguages(page: Page): Promise<string[] | null> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("asterism_v2", 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const config = await new Promise<{ uiLanguage: string; language: string } | undefined>(
        (resolve, reject) => {
          const get = db.transaction("state", "readonly").objectStore("state").get("section:config");
          get.onsuccess = () => resolve(get.result);
          get.onerror = () => reject(get.error);
        },
      );
      return config ? [config.uiLanguage, config.language] : null;
    } finally {
      db.close();
    }
  });
}

/** Every font the browser really used for on-page text, with a sample of that text. */
async function renderedFonts(page: Page): Promise<Record<string, string>> {
  interface Node {
    nodeId: number;
    nodeType: number;
    nodeValue: string;
    children?: Node[];
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = (await cdp.send("DOM.getDocument", { depth: -1 })) as unknown as { root: Node };
  const owners: { nodeId: number; text: string }[] = [];
  const walk = (node: Node) => {
    const text = (node.children ?? [])
      .filter((child) => child.nodeType === 3)
      .map((child) => child.nodeValue)
      .join("")
      .trim();
    if (text) owners.push({ nodeId: node.nodeId, text });
    node.children?.forEach(walk);
  };
  walk(root);
  const used: Record<string, string> = {};
  await Promise.all(
    owners.map(async ({ nodeId, text }) => {
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      for (const font of fonts) used[font.familyName] ??= text.slice(0, 40);
    }),
  );
  await cdp.detach();
  return used;
}

for (const { browserLocale, lang, heading } of FIRST_VISITS) {
  test(`a first visit with ${browserLocale} opens in ${lang}`, async ({ browser }) => {
    await withPage(browser, browserLocale, async (page) => {
      await open(page);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
      await expect(page).toHaveTitle(/^Asterism · /);

      // The static "en" may be seen while parsing; no other language or title may flash.
      const { langs, titles } = await seen(page);
      expect(langs.filter((value) => value !== "en" && value !== lang)).toEqual([]);
      expect(langs.at(-1)).toBe(lang);
      expect(titles).toEqual(["Asterism", await page.title()]);

      await expect.poll(() => savedLanguages(page)).toEqual([lang, lang]);
    });
  });
}

test("a saved language survives in a browser with another language", async ({ browser }) => {
  await withPage(browser, "en-US", async (page) => {
    await open(page);
    await page.locator("select").first().selectOption("ja");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect.poll(() => savedLanguages(page)).toEqual(["ja", "ja"]);

    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("シグナル探索");
    expect((await seen(page)).langs.filter((value) => value !== "en")).toEqual(["ja"]);

    // States written before the synchronous copy existed only have the saved config.
    await page.evaluate(() => localStorage.removeItem("asterism_ui_language"));
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("シグナル探索");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  });
});

test("Japanese, Simplified Chinese and Korean never use the Traditional Chinese font", async ({
  browser,
}) => {
  await withPage(browser, "zh-TW", async (page) => {
    await open(page);
    const traditional = await renderedFonts(page);
    if (process.platform === "win32") {
      expect(Object.keys(traditional)).toContain("Microsoft JhengHei UI");
    }

    // Switching in place must be enough: no reload between languages.
    for (const lang of ["ja", "zh-CN", "ko"]) {
      await page.locator("select").first().selectOption(lang);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      const fonts = await renderedFonts(page);
      expect(
        Object.entries(fonts).filter(([family]) => family.includes("JhengHei")),
        `fonts used in ${lang}`,
      ).toEqual([]);
    }
  });
});
