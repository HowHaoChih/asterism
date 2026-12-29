import { expect, test, type Locator, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/**
 * The two star charts and the last taste group on a phone: names that can be read in full, at
 * 12 CSS px or more and clear of each other, a touch way to the close-up, and no empty page.
 * Synthetic people and repositories, fully offline.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const LONG_LOGIN = "wandering-maintainer-of-many-widgets-42";
const LONG_TOPIC = "command-line-interface-for-monorepo-maintainers";
const PEOPLE = [
  "antfu", LONG_LOGIN, "ada", "grace-hopper", "linus-kernel-dev", "margaret-h", "ken",
  "dennis-ritchie", "barbara-liskov", "edsger", "katherine-johnson", "alan-t", "radia-perlman", "tim",
];
const MIN_NAME_PX = 12;

const seed = () => {
  const repos: Record<string, unknown> = {};
  const decisions: Record<string, unknown> = {};
  const events: unknown[] = [];
  for (let i = 0; i < 18; i += 1) {
    const repo = `acme/repo-${i}`;
    repos[repo] = {
      fullName: repo,
      description: "Synthetic",
      language: ["TypeScript", "Rust", "Go"][i % 3],
      stars: 100 + i,
      topics: [LONG_TOPIC, ...(i % 2 ? ["cli"] : ["testing"]), ...(i % 3 ? [] : ["compiler"])],
      createdAt: "2024-01-01T00:00:00Z",
      pushedAt: "2026-12-01T00:00:00Z",
      archived: false,
      htmlUrl: `https://github.com/${repo}`,
    };
    if (i < 10) decisions[repo] = { repo, decision: "keep", decidedAt: "2026-12-10T00:00:00Z" };
    PEOPLE.forEach((login, p) => {
      if ((i + p) % (2 + (p % 4)) === 0) {
        events.push({ login, repo, starredAt: "2026-12-12T00:00:00Z", starsWhenSeen: null });
      }
    });
  }
  return { repos, decisions, events };
};

let pageErrors: string[] = [];
test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});
test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

interface Options {
  theme: "light" | "dark";
  locale: (typeof LOCALES)[number];
  fontScale?: "default" | "large";
}

async function openPeople(page: Page, { theme, locale, fontScale = "default" }: Options) {
  const state = {
    __asterismEnvelope: 1,
    revision: 9999,
    savedAt: Date.now(),
    state: {
      version: 2,
      demoSeed: false,
      config: {
        mode: "live",
        me: "reader",
        uiLanguage: locale,
        tastemakers: PEOPLE.map((login) => ({ login, note: "", weight: 1 })),
      },
      ...seed(),
      userOrgs: {},
      summaries: {},
      briefs: {},
      suggestions: [],
      tasteMemory: {},
    },
  };
  await page.addInitScript(
    ([json, themeName, language, size]) => {
      localStorage.setItem("asterism_v2_state_fallback", json);
      localStorage.setItem("asterism_theme", themeName);
      localStorage.setItem("asterism_ui_language", language);
      localStorage.setItem(
        "asterism:appearance-preferences",
        JSON.stringify({ accent: "ink", fontScale: size, motion: "system" }),
      );
    },
    [JSON.stringify(state), theme, locale, fontScale] as const,
  );
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator("html")).toHaveAttribute("data-font-size", fontScale);
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-people-mobile" : "nav-people").click();
  await expect(page.locator("tr[data-login]")).toHaveCount(PEOPLE.length);
}

/** A finger on the middle of a star, wherever the names or other stars are. */
async function tapStar(page: Page, star: Locator) {
  await star.scrollIntoViewIfNeeded();
  const box = (await star.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** The chosen name as it is painted: its text, its size, what covers it and what cuts it off. */
const chosenName = (page: Page) =>
  page.locator(".taste-map__svg").evaluate((svg: SVGSVGElement) => {
    const text = svg.querySelector<SVGTextElement>(
      ".taste-map__chosen text, .taste-map__node.is-active .taste-map__label",
    )!;
    const point = svg.querySelector(".taste-map__node.is-active .taste-map__point")!.getBoundingClientRect();
    const box = text.getBoundingClientRect();
    const frame = svg.getBoundingClientRect();
    const covering = [...svg.querySelectorAll("circle, .taste-map__label")].filter((other) => {
      if (!(text.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      const o = other.getBoundingClientRect();
      return o.left < box.right && o.right > box.left && o.top < box.bottom && o.bottom > box.top;
    });
    return {
      name: text.textContent,
      px: Number.parseFloat(getComputedStyle(text).fontSize) * text.getScreenCTM()!.a,
      covered: covering.length,
      cut: box.left < frame.left - 0.5 || box.right > frame.right + 0.5 || box.top < frame.top - 0.5 || box.bottom > frame.bottom + 0.5,
      above: box.bottom <= point.top + 0.5,
    };
  });

/** The names of the people chart: their least size, and those that touch or leave the chart. */
const chartNames = (page: Page) =>
  page.locator(".cg-map").evaluate((svg: SVGSVGElement) => {
    const frame = svg.getBoundingClientRect();
    const names = [...svg.querySelectorAll<SVGTextElement>(".cg-label")].map((el) => ({
      name: el.textContent,
      px: Number.parseFloat(getComputedStyle(el).fontSize) * el.getScreenCTM()!.a,
      box: el.getBoundingClientRect(),
    }));
    const faults: string[] = [];
    names.forEach((a, i) => {
      if (a.box.left < frame.left - 0.5 || a.box.right > frame.right + 0.5) faults.push(`${a.name} is cut off`);
      for (const b of names.slice(i + 1)) {
        const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (x > 0.5 && y > 0.5) faults.push(`${a.name} runs into ${b.name}`);
      }
    });
    return { count: names.length, px: Math.min(...names.map((n) => n.px)), faults };
  });

async function expectChartNames(page: Page, where: string, least: number) {
  // Polled: a close-up glides there, and the names are laid out once the chart has its size.
  await expect
    .configure({ soft: true, timeout: 4_000 })
    .poll(async () => {
      const { count, px, faults } = await chartNames(page);
      return [
        ...faults,
        ...(count < least ? [`only ${count} names`] : []),
        ...(px < MIN_NAME_PX - 0.01 ? [`a name is ${px.toFixed(1)}px`] : []),
      ];
    }, where)
    .toEqual([]);
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [width, height] of [[390, 844], [412, 915]] as const) {
  for (const theme of ["light", "dark"] as const) {
    for (const locale of LOCALES) {
      for (const fontScale of ["default", "large"] as const) {
        test.describe(`${width} ${theme} ${locale} ${fontScale}`, () => {
          test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

          test("names are readable and no group is an empty page", async ({ page }, info) => {
            await openPeople(page, { theme, locale, fontScale });
            await page.locator("#people-tab-taste").tap();
            const map = page.getByTestId("taste-constellation");
            await settle(page);

            for (const label of ["@antfu", `@${LONG_LOGIN}`, LONG_TOPIC]) {
              await tapStar(page, map.locator(`.taste-map__node[aria-label*="${label},"] .taste-map__point`));
              await expect(map.locator(".taste-map__detail-main strong")).toHaveText(label);
              const { px, ...seen } = await chosenName(page);
              expect.soft(seen, label).toEqual({ name: label, covered: 0, cut: false, above: true });
              expect.soft(px, `${label}: CSS px`).toBeGreaterThanOrEqual(MIN_NAME_PX - 0.01);
            }
            // Choosing only previews: the jump to Explore stays behind its own button.
            await expect(map.locator(".taste-map__action")).toBeVisible();
            await page.screenshot({ path: info.outputPath("map.png") });
            await page.getByTestId("taste-map-list-toggle").tap();
            await expect(page.getByTestId("taste-map-list").getByRole("button")).toHaveCount(
              await map.locator(".taste-map__node").count(),
            );

            await page.getByTestId("people-taste-index-trajectory").tap();
            await page.locator(".cg-map").scrollIntoViewIfNeeded();
            await expectChartNames(page, "at rest", 5);
            await page.screenshot({ path: info.outputPath("people.png") });

            // A tap names the person; the button in the card does what a double click does.
            const star = page.locator('.cg-node[data-login="antfu"]');
            await tapStar(page, star.locator("circle").first());
            await expect(star).toHaveAttribute("aria-pressed", "true");
            await expect(page.locator(".cg-label", { hasText: "antfu" })).toBeVisible();
            await expectChartNames(page, "antfu chosen", 1);
            const focus = page.getByTestId("constellation-focus");
            const reach = await focus.evaluate((el) => {
              const { left, top, width: w, height: h } = el.getBoundingClientRect();
              return [[-21.5, 0], [21.5, 0], [0, -21.5], [0, 21.5]].filter(([dx, dy]) =>
                el.contains(document.elementFromPoint(left + w / 2 + dx!, top + h / 2 + dy!)),
              ).length;
            });
            expect.soft(reach, "the close-up button is a 44px target").toBe(4);
            await focus.tap();
            await expect(page.getByTestId("constellation-show-all")).toBeVisible();
            await expectChartNames(page, "close-up", 1);
            await page.getByTestId("constellation-show-all").tap();
            await expect(page.locator(".cg-map")).toHaveAttribute("viewBox", "0 0 600 560");

            await page.getByTestId("people-taste-index-deeper").tap();
            await expect(page.getByTestId("topic-galaxy-chart")).toBeVisible();
            await expect(page.getByTestId("observatory-signals-toggle")).toHaveAttribute("aria-expanded", "true");
            await page.screenshot({ path: info.outputPath("deeper.png") });
            expect(await sideways(page)).toBeLessThanOrEqual(0);
          });
        });
      }
    }
  }
}

for (const width of [1440, 2560]) {
  for (const theme of ["light", "dark"] as const) {
    test(`desktop ${width} ${theme} shows the whole chosen name and keeps its folds`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 1000 });
      await openPeople(page, { theme, locale: "en" });
      await page.locator("#people-tab-taste").click();
      await settle(page);
      const map = page.getByTestId("taste-constellation");
      for (const label of ["@antfu", `@${LONG_LOGIN}`, LONG_TOPIC]) {
        await map.locator(`.taste-map__node[aria-label*="${label},"]`).focus();
        const seen = await chosenName(page);
        expect.soft(seen, label).toMatchObject({ name: label, covered: 0, cut: false });
      }
      await page.screenshot({ path: info.outputPath("map.png") });
      await expect(page.getByTestId("observatory-signals-toggle")).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator(".cg-label")).toHaveCount(12);
      await page.locator('.cg-node[data-login="antfu"]').dblclick();
      await expect(page.getByTestId("constellation-show-all")).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  }
}

test.describe("412 dark controls", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("the map controls are 44px while the panel slides in and after it", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("asterism_theme", "dark"));
    await page.goto("/");
    await expect(page.getByTestId("repo-row").first()).toBeVisible();
    await page.getByTestId("nav-people-mobile").tap();
    await page.locator("#people-tab-taste").tap();
    const list = page.getByTestId("taste-map-list-toggle");
    await expect(list).toBeVisible();

    // Holds the entrance at 160 moments and reads layout, style and painted box in the same frame.
    const { held, short, frames } = await list.evaluate((el: HTMLElement) => {
      const panel = el.closest<HTMLElement>(".people-panel")!;
      panel.style.animation = "none";
      void panel.offsetHeight;
      panel.style.animation = "";
      const entrance = panel.getAnimations()[0]!;
      entrance.pause();
      const duration = Number(entrance.effect!.getComputedTiming().duration);
      const all = Array.from({ length: 160 }, (_, i) => {
        entrance.currentTime = (duration * i) / 160;
        const { top, bottom, height } = el.getBoundingClientRect();
        return {
          at: entrance.currentTime, layout: el.offsetHeight, style: getComputedStyle(el).height,
          painted: height, top, bottom, shift: getComputedStyle(panel).translate,
        };
      });
      // Stay in a frame whose painted box reads less than 44, if this layout has one.
      const less = all.filter((frame) => frame.painted < 44);
      const stay = less[0] ?? all[40]!;
      entrance.currentTime = stay.at;
      return { held: stay, short: less.length, frames: all };
    });
    console.log(`entrance: ${short}/160 frames read less than 44, held ${JSON.stringify(held)}, Playwright ${JSON.stringify(await list.boundingBox())}`);
    for (const { layout, style } of frames) expect([layout, style]).toEqual([44, "44px"]);

    let pressed = false;
    const tapEdges = async () => {
      const box = (await list.boundingBox())!;
      for (const y of [1, 43]) {
        await page.touchscreen.tap(box.x + box.width / 2, box.y + y);
        pressed = !pressed;
        await expect(list).toHaveAttribute("aria-pressed", String(pressed));
      }
    };
    await tapEdges();
    await page.locator(".people-panel").evaluate((panel) => panel.getAnimations()[0]!.finish());
    const rest = (await list.boundingBox())!;
    console.log(`entrance: at rest ${JSON.stringify(rest)}`);
    expect(rest.height).toBe(44);
    await tapEdges();
  });
});
