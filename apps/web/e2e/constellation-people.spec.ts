import { expect, test, type Page } from "@playwright/test";

/**
 * People and Settings gates: the star chart and its panel, the following roster, the Starter
 * Pack star signs and the settings index. Fully offline, on the demo snapshot.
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

const SMALL = { width: 1024, height: 768 };

async function openChart(page: Page, viewport?: { width: number; height: number }) {
  await openApp(page, viewport);
  await page.getByTestId("nav-people").click();
  await page.getByRole("tab", { name: /^品味畫像/ }).click();
  await expect(page.getByTestId("taste-constellation")).toBeVisible();
  // The taste map leads the profile. Use the section index to reach the curator graph.
  await page.getByTestId("people-taste-index-trajectory").press("Enter");
  await expect(page.locator(".cg-node").first()).toBeVisible();
  // The lines draw themselves once per session; wait until they are at rest.
  await expect
    .poll(() =>
      page.locator(".cg-map").evaluate(
        (svg) =>
          svg.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length,
      ),
    )
    .toBe(0);
}

async function expectPanelOnScreen(page: Page, viewport: { width: number; height: number }) {
  const box = await page.getByTestId("constellation-card").boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, "the panel ends below the window").toBeLessThanOrEqual(
    viewport.height,
  );
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
}

test.describe("People: star chart", () => {
  test("at 1024x768 the panel of a hovered or clicked star is on screen", async ({ page }) => {
    await openChart(page, SMALL);
    await expectPanelOnScreen(page, SMALL);
    const main = page.locator("main");
    const initialScroll = await main.evaluate((element) => element.scrollTop);

    const panel = page.getByTestId("constellation-card");
    const logins = await page
      .locator(".cg-node")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-login") ?? ""));
    expect(logins.length).toBeGreaterThan(2);
    for (const login of logins) {
      await page.locator(`.cg-node[data-login="${login}"]`).hover();
      await expect(panel.getByRole("link", { name: `@${login}` })).toBeInViewport({ ratio: 1 });
      await expectPanelOnScreen(page, SMALL);
    }

    const star = page.locator(`.cg-node[data-login="${logins[0]}"]`);
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    // Pinned: the card stays when the pointer leaves the chart.
    await page.mouse.move(0, 0);
    await expect(panel.getByRole("link", { name: `@${logins[0]}` })).toBeInViewport({ ratio: 1 });
    await expectPanelOnScreen(page, SMALL);
    // Interacting with the graph keeps the stars and their panel in view.
    expect(await main.evaluate((element) => element.scrollTop)).toBe(initialScroll);
  });

  test("the legend filters toggle and narrow the lines", async ({ page }) => {
    await openChart(page);
    const lines = page.locator(".cg-hit");
    const all = await lines.count();
    const ownLines = page.locator('.cg-hit[data-edge^="@me:"]');
    const own = await ownLines.count();
    expect(own).toBeGreaterThan(0);
    expect(own).toBeLessThan(all);

    for (const [filter, remaining] of [
      ["consensus", all - own],
      ["affinity", own],
    ] as const) {
      const button = page.locator(`.cg-filter[data-filter="${filter}"]`);
      await expect(button).toHaveAttribute("aria-pressed", "false");
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(lines).toHaveCount(remaining);
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "false");
      await expect(lines).toHaveCount(all);
    }

    const luminary = page.locator('.cg-filter[data-filter="luminary"]');
    await luminary.click();
    await expect(luminary).toHaveAttribute("aria-pressed", "true");
    await luminary.click();
    await expect(luminary).toHaveAttribute("aria-pressed", "false");
  });

  test("a click on a line lists the repositories both people starred", async ({ page }) => {
    await openChart(page);
    // Lines are thin curves that cross: look for a point where the browser hits one of them.
    const target = await page.evaluate(() => {
      for (const path of document.querySelectorAll<SVGPathElement>(
        '.cg-hit:not([data-edge^="@me:"])',
      )) {
        const matrix = path.getScreenCTM();
        if (!matrix) continue;
        for (let step = 2; step <= 18; step += 1) {
          const point = path
            .getPointAtLength((path.getTotalLength() * step) / 20)
            .matrixTransform(matrix);
          if (document.elementFromPoint(point.x, point.y) === path) {
            return { x: point.x, y: point.y, edge: path.dataset.edge! };
          }
        }
      }
      return null;
    });
    expect(target, "no line of the chart can be reached with the pointer").not.toBeNull();

    await page.mouse.click(target!.x, target!.y);
    const panel = page.getByTestId("constellation-card");
    const pair = (await panel.getByTestId("constellation-pair").innerText()).toLowerCase();
    for (const login of target!.edge.split(":")) expect(pair).toContain(`@${login}`);
    const shared = await panel.getByTestId("constellation-shared").locator("li").count();
    expect(shared).toBeGreaterThan(0);
    await expect(panel).toContainText(`共同按星 ${shared} 個`);
  });

  test("the panel leads from a person to a shared repository and back", async ({ page }) => {
    await openChart(page);
    const panel = page.getByTestId("constellation-card");
    await page.locator(".cg-node").first().click();

    const peer = panel
      .getByTestId("constellation-peers")
      .locator('[data-peer]:not([data-peer^="@me:"])')
      .first();
    const edge = (await peer.getAttribute("data-peer")) ?? "";
    const count = Number(await peer.locator(".tabular").innerText());
    await peer.click();
    const shared = panel.getByTestId("constellation-shared").getByRole("button");
    await expect(shared).toHaveCount(count);
    await expect(panel.getByTestId("constellation-back")).toBeFocused();

    const repo = (await shared.first().getAttribute("title")) ?? "";
    await shared.first().click();
    const drawer = page.getByTestId("triage-drawer");
    await expect(drawer).toHaveAttribute("data-repo", repo);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    await panel.getByTestId("constellation-back").click();
    await expect(panel.locator(`[data-peer="${edge}"]`)).toBeFocused();
  });
});

test.describe("People: following and Starter Packs", () => {
  test("the add popover opens on its login field and closes with Escape", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("nav-people").click();
    const trigger = page.getByTestId("people-add");
    await expect(trigger).toHaveAccessibleName("加入追蹤");
    await trigger.click();

    const popover = page.getByTestId("people-add-popover");
    await expect(popover).toBeInViewport({ ratio: 1 });
    const login = popover.getByRole("textbox", { name: "新增追蹤 GitHub 帳號" });
    await expect(login).toBeFocused();
    const submit = popover.getByRole("button", { name: "加入追蹤" });
    await expect(submit).toBeDisabled();
    await page.keyboard.type("sxjk");
    await expect(login).toHaveValue("sxjk");
    await expect(submit).toBeEnabled();

    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  test("the four weight ticks set and show the weight of a person", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("nav-people").click();
    const name = await page
      .getByRole("radiogroup", { name: /訊號權重/ })
      .first()
      .getAttribute("aria-label");
    const ticks = page.getByRole("radiogroup", { name: name ?? "" });
    await expect(ticks.getByRole("radio")).toHaveCount(4);

    const steps = ["0.5×", "1×", "1.5×", "2×"];
    for (const index of [3, 0, 2]) {
      await ticks.locator(".rt-tick").nth(index).click();
      await expect(ticks.getByRole("radio", { name: steps[index], exact: true })).toBeChecked();
      await expect(ticks.locator("[data-filled]")).toHaveCount(index + 1);
    }

    // The weight lives in the store, not in the control.
    await page.getByTestId("nav-explore").click();
    await page.getByTestId("nav-people").click();
    await expect(ticks.getByRole("radio", { name: "1.5×", exact: true })).toBeChecked();
  });

  test("every Starter Pack draws its own 72x72 star sign", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("nav-people").click();
    const card = page.getByTestId("coldstart-card");
    await expect(card.getByTestId("coldstart-pack-ai-infra")).toBeVisible();
    // The panel slides in vertically. While it moves, the float rects of a 72px box can read
    // 72 +/- 2^-14 high, so measure once the entrance has finished.
    await card.evaluate(async (node) => {
      const entering = document
        .getAnimations()
        .filter((a) => (a.effect as KeyframeEffect).target?.contains(node));
      await Promise.all(entering.map((a) => a.finished));
    });

    const packs = await card
      .locator('li[data-testid^="coldstart-pack-"]')
      .evaluateAll((items) =>
        items.map((item) => {
          const svg = item.querySelector("svg[data-constellation]");
          const box = svg?.getBoundingClientRect();
          return {
            id: item.getAttribute("data-testid")!.replace("coldstart-pack-", ""),
            seed: svg?.getAttribute("data-constellation"),
            size: [box?.width, box?.height],
            stars: svg?.querySelectorAll("circle").length ?? 0,
            lines: svg?.querySelectorAll("line").length ?? 0,
            shape: svg?.innerHTML,
          };
        }),
      );
    expect(packs.length).toBeGreaterThan(1);
    for (const pack of packs) {
      expect(pack.seed).toBe(pack.id);
      expect(pack.size).toEqual([72, 72]);
      expect(pack.stars).toBeGreaterThan(2);
      expect(pack.lines).toBeGreaterThan(1);
    }
    expect(new Set(packs.map((pack) => pack.shape)).size).toBe(packs.length);
  });
});

test.describe("Settings: index and folded sections", () => {
  /** Horizontal overflow of the page, and where the sections and the index end up. */
  const readSettingsLayout = (page: Page) =>
    page.evaluate(() => {
      const main = document.querySelector("main")!;
      const nav = document.querySelector('[data-testid="settings-nav"]')!.getBoundingClientRect();
      const sections = Array.from(document.querySelectorAll(".settings-anchor"), (el) =>
        el.getBoundingClientRect(),
      );
      return {
        overflow: main.scrollWidth - main.clientWidth,
        gap: Math.min(...sections.map((box) => box.left)) - nav.right,
        beyond:
          Math.max(...sections.map((box) => box.right)) - main.getBoundingClientRect().right,
        narrowest: Math.min(...sections.map((box) => box.width)),
      };
    });

  test("the index with its health dots stays beside the sections", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("nav-settings").click();
    const nav = page.getByTestId("settings-nav");
    const dots = nav.locator(".settings-health");
    // The index is also "hidden" while the view is still loading.
    await expect(page.locator(".settings-anchor").first()).toBeVisible();

    // Below 1152px the index gives its column to the sections and is a row above them.
    await page.setViewportSize(SMALL);
    await expect(nav).toBeInViewport({ ratio: 1 });
    const row = (await nav.boundingBox())!;
    expect(row.height).toBeLessThanOrEqual(44);
    const first = (await page.locator(".settings-anchor").first().boundingBox())!;
    expect(first.y).toBeGreaterThanOrEqual(row.y + row.height);
    const single = await readSettingsLayout(page);
    expect(single.overflow).toBeLessThanOrEqual(0);
    expect(single.beyond).toBeLessThanOrEqual(0);
    expect(single.narrowest).toBeGreaterThan(640);

    for (const viewport of [{ width: 1152, height: 768 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport);
      await expect(nav).toBeInViewport({ ratio: 1 });
      await expect(nav.getByRole("link")).toHaveCount(7);
      await expect(dots).toHaveCount(3);
      for (const dot of await dots.all()) await expect(dot).toBeInViewport({ ratio: 1 });
      const layout = await readSettingsLayout(page);
      expect(layout.overflow).toBeLessThanOrEqual(0);
      expect(layout.gap, "the index overlaps the sections").toBeGreaterThan(0);
      expect(layout.beyond).toBeLessThanOrEqual(0);
      expect(layout.narrowest).toBeGreaterThan(400);
    }

    // A demo session: nothing is connected yet, nothing is broken. Only sections that can be
    // connected or fail carry a dot.
    expect(
      await nav
        .getByRole("link")
        .evaluateAll((links) =>
          links.map((el) => [
            el.getAttribute("data-testid"),
            el.querySelector(".settings-health")?.getAttribute("data-health") ?? null,
          ]),
        ),
    ).toEqual([
      ["settings-nav-general", null],
      ["settings-nav-github", "off"],
      ["settings-nav-gist", "off"],
      ["settings-nav-ai", "off"],
      ["settings-nav-rules", null],
      ["settings-nav-backup", null],
      ["settings-nav-data", null],
    ]);

    const ai = page.getByTestId("settings-nav-ai");
    await ai.click();
    await expect(ai).toHaveAttribute("aria-current", "location");
    await expect(nav.locator("[aria-current]")).toHaveCount(1);
    await expect(page.locator("#settings-section-ai")).toBeFocused();
    await expect(page.locator("#settings-section-ai")).toBeInViewport();
    await expect(nav).toBeInViewport({ ratio: 1 });
  });

  test("a connected GitHub section folds away and unfolds", async ({ page }) => {
    // A bridge that holds a token on the server side: no secret and no request is needed.
    await page.route("**/api/local/bootstrap", (route) =>
      route.fulfill({
        json: { available: true, hasGithubToken: true, detectedEnvVars: [], ollamaModels: [] },
      }),
    );
    await openApp(page);
    await page.getByTestId("nav-settings").click();
    const login = page.getByTestId("github-login-input");
    await login.fill("octocat");
    // The draft is saved when the field loses the focus.
    await login.blur();
    await expect(page.getByTestId("settings-nav-github").locator(".settings-health")).toHaveAttribute(
      "data-health",
      "ok",
    );

    // The form never folds while it is in use, only on the next visit.
    await expect(login).toBeVisible();
    await page.getByTestId("nav-people").click();
    await page.getByTestId("nav-settings").click();

    const section = page.locator("#settings-section-github");
    const toggle = section.locator("button[aria-expanded][aria-controls]").first();
    await expect(toggle).toHaveAccessibleName(/^管理/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(login).not.toBeInViewport();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(login).toBeInViewport();
    await expect(login).toHaveValue("octocat");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(login).not.toBeInViewport();
  });
});
