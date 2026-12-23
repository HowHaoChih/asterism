import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Visual craft gates: list density, frozen headlines, motion rules, the peek drawer, the
 * merged toast, contrast and focus. Everything is measured on the rendered page (geometry,
 * computed styles, running animations), never on class names alone. Fully offline.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

/**
 * Offline guard: abort every non-local request; all but avatar images are recorded.
 * The dev server's local bridge is stubbed, because it could reach a real model with the
 * developer's own keys and would make the app depend on the machine it runs on.
 */
test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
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
    blockedExternal.push(url);
    return route.abort();
  });
});

test.afterEach(() => {
  expect(blockedExternal, "external requests must stay at zero").toEqual([]);
  expect(pageErrors, "the page must not throw").toEqual([]);
});

async function openApp(page: Page, viewport = { width: 1440, height: 900 }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

const rows = (page: Page) => page.getByTestId("repo-row");
const rowOf = (page: Page, repo: string) =>
  page.locator(`[data-testid="repo-row"][data-repo="${repo}"]`);

function repoNames(page: Page): Promise<string[]> {
  return rows(page).evaluateAll((items) => items.map((el) => el.getAttribute("data-repo") ?? ""));
}

function rowHeights(page: Page): Promise<Record<string, number>> {
  return rows(page).evaluateAll((items) =>
    Object.fromEntries(
      items.map((el) => [el.getAttribute("data-repo"), el.getBoundingClientRect().height]),
    ),
  );
}

/** Rows that lie completely inside the scroll area, below the sticky toolbar. */
function fullyVisibleRows(page: Page): Promise<number> {
  return page.evaluate(() => {
    const main = document.querySelector("main")!.getBoundingClientRect();
    const toolbar = document
      .querySelector('[data-testid="explore-toolbar"]')!
      .getBoundingClientRect();
    const bottom = Math.min(main.bottom, window.innerHeight);
    return Array.from(document.querySelectorAll('[data-testid="repo-row"]')).filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top >= toolbar.bottom - 0.5 && rect.bottom <= bottom + 0.5;
    }).length;
  });
}

/** Records every scripted animation of a list row or of the copy a leaving row leaves behind. */
async function recordRowAnimations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __rowAnimations: string[] }).__rowAnimations = log;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.matches("li[data-repo]")) log.push(this.getAttribute("data-repo") ?? "");
      return animate.apply(this, args);
    };
  });
  return () =>
    page.evaluate(() =>
      (window as unknown as { __rowAnimations: string[] }).__rowAnimations.slice(),
    );
}

/** What is moving in the list right now, apart from the fade that reveals a row's buttons. */
function runningRowAnimations(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("li[data-repo]")).flatMap((row) => {
      const inside = row.getAnimations({ subtree: true }).filter((animation) => {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        const isReveal =
          animation instanceof CSSTransition &&
          animation.transitionProperty === "opacity" &&
          target !== row;
        return !isReveal;
      });
      return [...row.getAnimations(), ...inside].map(
        (animation) => `${row.getAttribute("data-repo")}: ${animation.constructor.name}`,
      );
    }),
  );
}

async function openDrawer(page: Page): Promise<Locator> {
  await page.keyboard.press("Enter");
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toBeVisible();
  return drawer;
}

test.describe("visual craft gates", () => {
  test("Explore shows at least seven complete rows at 1440x900", async ({ page }) => {
    await openApp(page);
    await expect.poll(() => fullyVisibleRows(page)).toBeGreaterThanOrEqual(7);
  });

  test("Explore: keeping the first headline never resizes the remaining rows", async ({ page }) => {
    await openApp(page);
    const [headline, ...rest] = await repoNames(page);
    await expect(rowOf(page, headline)).toHaveAttribute("data-lead", "true");
    const leads = await page.locator('[data-testid="repo-row"][data-lead="true"]').count();
    const before = await rowHeights(page);

    await page.keyboard.press("s");
    await expect(rowOf(page, headline)).toHaveCount(0);

    expect(await repoNames(page)).toEqual(rest);
    // No other row is promoted into the free headline slot.
    await expect(page.locator('[data-testid="repo-row"][data-lead="true"]')).toHaveCount(leads - 1);
    const after = await rowHeights(page);
    for (const repo of rest) {
      expect(Math.abs(after[repo] - before[repo]), `${repo} changed height`).toBeLessThanOrEqual(0.5);
    }
  });

  test("Explore: S / X / J / K triage never animates a row", async ({ page }) => {
    const recorded = await recordRowAnimations(page);
    await openApp(page);
    const total = await rows(page).count();

    const selected = page.locator('[data-testid="repo-row"][data-selected="true"]');
    const steps = [
      { key: "j", position: "2", count: total },
      { key: "k", position: "1", count: total },
      { key: "s", position: "1", count: total - 1 },
      { key: "j", position: "2", count: total - 1 },
      { key: "x", position: "2", count: total - 2 },
    ];
    for (const { key, position, count } of steps) {
      await page.keyboard.press(key);
      expect(await runningRowAnimations(page), `"${key}" animated the list`).toEqual([]);
      await expect(rows(page)).toHaveCount(count);
      await expect(selected).toHaveAttribute("aria-posinset", position);
    }
    expect(await recorded()).toEqual([]);

    // Control: a pointer decision does animate, so the recorder is known to work.
    await selected.getByRole("button", { name: /^收錄/ }).click();
    await expect(rows(page)).toHaveCount(total - 3);
    expect((await recorded()).length).toBeGreaterThan(0);
  });

  test("Drawer: the list behind stays sharp and the header takes over the repo name", async ({
    page,
  }) => {
    await openApp(page);
    const drawer = await openDrawer(page);
    const repo = (await drawer.getAttribute("data-repo")) ?? "";

    const backdrop = await page.locator(".triage-backdrop").evaluate((el) => {
      const style = getComputedStyle(el);
      return { width: el.getBoundingClientRect().width, filter: style.backdropFilter };
    });
    expect(backdrop).toEqual({ width: 1440, filter: "none" });

    const headerRepo = drawer.getByTestId("drawer-header-repo");
    await expect(headerRepo).toHaveText(repo);
    await expect(headerRepo).toHaveCSS("opacity", "0");

    // The details make the page longer than the window whatever the brief contains.
    await drawer.getByTestId("drawer-details").locator("summary").click();
    await drawer.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(headerRepo).toHaveCSS("opacity", "1");
    await expect(headerRepo).toBeInViewport();

    await drawer.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(headerRepo).toHaveCSS("opacity", "0");
  });

  test("Drawer: X skips at once, without asking for a reason", async ({ page }) => {
    await openApp(page);
    const [first, second] = await repoNames(page);
    const drawer = await openDrawer(page);
    await expect(drawer).toHaveAttribute("data-repo", first);

    await page.keyboard.press("x");
    await expect(drawer).toHaveAttribute("data-repo", second);
    await expect(rowOf(page, first)).toHaveCount(0);
    await expect(page.getByTestId("drawer-skip-menu")).toHaveCount(0);
    await expect(page.locator(".toast-pill")).toContainText(`已略過 ${first}`);
  });

  test("Drawer: closing removes the real dialog at once and leaves no copy behind", async ({
    page,
  }) => {
    await openApp(page);
    await openDrawer(page);

    // Timed inside the page, so a slow test runner cannot distort the 350ms.
    const result = await page.evaluate(async () => {
      const copies = () => document.querySelectorAll("body > [inert][aria-hidden='true']").length;
      const isOpen = () => document.querySelector('[data-testid="triage-drawer"]') !== null;
      const firstCopy = new Promise<{ copies: number; open: boolean }>((resolve) => {
        const observer = new MutationObserver(() => {
          if (copies() === 0) return;
          observer.disconnect();
          resolve({ copies: copies(), open: isOpen() });
        });
        observer.observe(document.body, { childList: true });
      });
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      const exit = await firstCopy;
      await new Promise((resolve) => setTimeout(resolve, 350));
      return { exit, settled: { copies: copies(), open: isOpen() } };
    });

    // Backdrop and panel fade as inert copies while the dialog itself is already gone.
    expect(result.exit).toEqual({ copies: 2, open: false });
    expect(result.settled).toEqual({ copies: 0, open: false });
  });

  test("Toast: three keeps share one counting pill and Z restores them in order", async ({
    page,
  }) => {
    await openApp(page);
    const before = await repoNames(page);
    const pill = page.locator(".toast-pill");

    for (let kept = 1; kept <= 3; kept += 1) {
      await page.keyboard.press("s");
      await expect(rows(page)).toHaveCount(before.length - kept);
    }
    await expect(pill).toHaveCount(1);
    await expect(pill).toContainText("已收錄 3 個專案");

    for (let left = 2; left >= 0; left -= 1) {
      await page.keyboard.press("z");
      await expect(rows(page)).toHaveCount(before.length - left);
      expect(await repoNames(page)).toEqual(before.slice(left));
    }
    await expect(pill).toHaveCount(1);
  });

  test("Dark theme: the selected segment stands out from its track", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("asterism_theme", "dark"));
    await openApp(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    const segments = page
      .getByTestId("explore-toolbar")
      .getByRole("button", { name: /^(7 天|30 天|90 天|全部)$/ });
    await expect(segments).toHaveCount(4);
    for (const segment of await segments.all()) {
      await segment.click();
      await expect(segment).toHaveAttribute("aria-pressed", "true");
      // Colours ease in, so poll. Translucent layers are flattened before they are compared.
      await expect
        .poll(() =>
          segment.evaluate((button) => {
            const context = document.createElement("canvas").getContext("2d", {
              willReadFrequently: true,
            })!;
            const layers: string[] = [];
            for (let el: Element | null = button; el; el = el.parentElement) {
              layers.unshift(getComputedStyle(el).backgroundColor);
            }
            const luminance = (colors: string[]) => {
              context.clearRect(0, 0, 1, 1);
              for (const color of colors) {
                context.fillStyle = color;
                context.fillRect(0, 0, 1, 1);
              }
              const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => {
                const channel = value / 255;
                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            };
            const selected = luminance(layers);
            const track = luminance(layers.slice(0, -1));
            return (Math.max(selected, track) + 0.05) / (Math.min(selected, track) + 0.05);
          }),
        )
        .toBeGreaterThan(1.1);
    }
  });

  test("Sidebar: a mouse click hands the focus to the page, the keyboard keeps it", async ({
    page,
  }) => {
    await openApp(page);
    const focusedInSidebar = () =>
      page.evaluate(() => document.activeElement?.closest("aside") !== null);

    for (const id of ["library", "people", "settings", "explore"]) {
      const item = page.getByTestId(`nav-${id}`);
      await item.click();
      await expect(item).toHaveAttribute("aria-current", "page");
      await expect(page.locator("main")).toBeFocused();
      // A key press is what would turn a leftover focus into a visible ring.
      await page.keyboard.press("Shift");
      expect(await focusedInSidebar()).toBe(false);
      await expect(page.locator("aside :focus-visible")).toHaveCount(0);
    }

    const library = page.getByTestId("nav-library");
    await library.focus();
    await page.keyboard.press("Enter");
    await expect(library).toHaveAttribute("aria-current", "page");
    await expect(library).toBeFocused();
  });

  test("Alt+1 to Alt+4 switch between the four views", async ({ page }) => {
    await openApp(page);
    for (const [digit, id] of [
      ["2", "library"],
      ["3", "people"],
      ["4", "settings"],
      ["1", "explore"],
    ]) {
      await page.keyboard.press(`Alt+${digit}`);
      await expect(page.getByTestId(`nav-${id}`)).toHaveAttribute("aria-current", "page");
      await expect(page.locator('aside [aria-current="page"]')).toHaveCount(1);
    }
  });

  test("Command palette offers the last opened repo first, under Continue reading", async ({
    page,
  }) => {
    await openApp(page);
    const palette = page.getByTestId("command-palette");
    const heading = palette.getByText("繼續閱讀", { exact: true });

    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette).toBeVisible();
    await expect(heading).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    const drawer = await openDrawer(page);
    const repo = (await drawer.getAttribute("data-repo")) ?? "";
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    await page.keyboard.press("ControlOrMeta+k");
    await expect(heading).toBeInViewport({ ratio: 1 });
    const first = palette.getByRole("option").first();
    await expect(first).toContainText(repo);
    await expect(first).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Enter");
    await expect(drawer).toHaveAttribute("data-repo", repo);
  });
});
