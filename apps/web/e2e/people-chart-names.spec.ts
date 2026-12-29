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
  /** Only these people, by weight, without repositories or events. */
  only?: { login: string; weight: number }[];
}

async function openPeople(page: Page, { theme, locale, fontScale = "default", only }: Options) {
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
        tastemakers: (only ?? PEOPLE.map((login) => ({ login, weight: 1 }))).map((p) => ({ ...p, note: "" })),
      },
      ...(only ? { repos: {}, decisions: {}, events: [] } : seed()),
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
  await expect(page.locator("tr[data-login]")).toHaveCount((only ?? PEOPLE).length);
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
    /** Stars under the plate of the name, or under the bare name where there is no plate. */
    const starsHidden = (root: SVGSVGElement) => {
      const plate = root.querySelector(".taste-map__chosen rect, .taste-map__node.is-active .taste-map__label")!.getBoundingClientRect();
      return [...root.querySelectorAll(".taste-map__point")].filter((star) => {
        const { left, top, width } = star.getBoundingClientRect();
        const [x, y] = [left + width / 2, top + width / 2];
        const dx = Math.max(plate.left - x, 0, x - plate.right);
        const dy = Math.max(plate.top - y, 0, y - plate.bottom);
        return Math.hypot(dx, dy) < width / 2 - 1;
      }).length;
    };
    const text = svg.querySelector<SVGTextElement>(
      ".taste-map__chosen text, .taste-map__node.is-active .taste-map__label",
    )!;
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
      hidden: starsHidden(svg),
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
              expect.soft(seen, label).toEqual({ name: label, covered: 0, cut: false, hidden: 0 });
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
            await expect(star).toBeFocused();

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

/**
 * Records the people chart in every painted frame while `actions` click its buttons, `[ms, test id]`
 * each. Returns the glide's frames and everything a reader could not read on the way.
 */
const recordGlide = (page: Page, actions: [number, string][], minPx: number) =>
  page.evaluate(
    async ([steps, least]) => {
      const svg = document.querySelector<SVGSVGElement>(".cg-map")!;
      const faults = new Set<string>();
      const spans: number[] = [];
      let [smallest, largest, layouts, layout] = [Infinity, 0, 0, ""];
      const read = () => {
        const frame = svg.getBoundingClientRect();
        spans.push(svg.viewBox.baseVal.width);
        const names = [...svg.querySelectorAll<SVGTextElement>(".cg-label")].map((el) => ({
          name: el.textContent!,
          px: Number.parseFloat(getComputedStyle(el).fontSize) * el.getScreenCTM()!.a,
          box: el.getBoundingClientRect(),
          at: `${el.textContent}@${el.getAttribute("x")},${el.getAttribute("y")}`,
        }));
        const now = names.map((n) => n.at).join();
        if (now !== layout) layouts += 1;
        layout = now;
        if (names.length === 0) faults.add("no names");
        names.forEach((a, i) => {
          smallest = Math.min(smallest, a.px);
          largest = Math.max(largest, a.px);
          if (a.px < least - 0.02) faults.add(`${a.name} too small`);
          if (a.box.left < frame.left - 0.5 || a.box.right > frame.right + 0.5) faults.add(`${a.name} cut off`);
          for (const b of names.slice(i + 1)) {
            const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
            const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
            if (x > 0.5 && y > 0.5) faults.add(`${a.name} runs into ${b.name}`);
          }
        });
      };
      read();
      layouts = 0;
      const queue = [...steps];
      const start = performance.now();
      const until = steps.at(-1)![0] + 450;
      while (performance.now() - start < until) {
        while (queue[0] && performance.now() - start >= queue[0][0]) {
          document.querySelector<HTMLElement>(`[data-testid="${queue.shift()![1]}"]`)!.click();
        }
        // After the chart's own frame callbacks and React's commit: what this frame paints.
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
        read();
      }
      const ends = new Set([spans[0], spans.at(-1)]);
      return {
        between: new Set(spans.filter((span) => !ends.has(span))).size,
        end: spans.at(-1)!, smallest, largest, layouts, faults: [...faults],
      };
    },
    [actions, minPx] as const,
  );

const [IN, OUT, RESET, FOCUS, ALL] = ["zoom-in", "zoom-out", "zoom-reset", "focus", "show-all"].map((id) => `constellation-${id}`) as [string, string, string, string, string];

for (const [width, height, theme, locale, fontScale] of [
  [390, 844, "light", "zh-TW", "default"],
  [390, 844, "dark", "en", "large"],
  [412, 915, "light", "ja", "large"],
  [412, 915, "dark", "ko", "default"],
] as const) {
  test.describe(`glide ${width} ${theme} ${fontScale}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    async function openChart(page: Page) {
      await openPeople(page, { theme, locale, fontScale });
      await page.locator("#people-tab-taste").tap();
      await page.getByTestId("people-taste-index-trajectory").tap();
      await expectChartNames(page, "at rest", 5);
      await tapStar(page, page.locator('.cg-node[data-login="antfu"] > circle').first());
      await expect(page.locator('.cg-node[data-login="antfu"]')).toHaveAttribute("aria-pressed", "true");
      await settle(page);
    }

    test("names stay readable in every frame of a zoom", async ({ page }) => {
      await openChart(page);
      const minPx = MIN_NAME_PX * (fontScale === "large" ? 1.25 : 1);
      for (const [name, actions, end] of [
        ["in", [[0, IN]], 500],
        ["out", [[0, OUT]], 600],
        ["in three times, quickly", [[0, IN], [60, IN], [120, IN]], 375],
        ["reset", [[0, RESET]], 600],
        ["in, turned back halfway", [[0, IN], [40, IN], [160, OUT], [240, OUT]], 600],
        ["close-up", [[0, FOCUS]], null],
        ["show all", [[0, ALL]], 600],
        ["in, reset halfway", [[0, IN], [150, RESET]], 600],
      ] as [string, [number, string][], number | null][]) {
        const seen = await recordGlide(page, actions, minPx);
        console.log(`glide ${width} ${fontScale} ${name}: ${JSON.stringify(seen)}`);
        expect.soft(seen.faults, name).toEqual([]);
        expect.soft(seen.between, `${name}: frames between the ends`).toBeGreaterThanOrEqual(3);
        // No name balloons on the way, and none is laid out frame by frame.
        expect.soft(seen.largest, `${name}: largest`).toBeLessThanOrEqual(minPx * 1.2);
        expect.soft(seen.layouts, `${name}: layouts`).toBeLessThanOrEqual(actions.length + 1);
        if (end !== null) expect.soft(seen.end, name).toBeCloseTo(end, 0);
      }
    });

    test("with reduced motion a zoom is one step", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openChart(page);
      for (const id of [IN, OUT, FOCUS, ALL]) {
        const seen = await recordGlide(page, [[0, id]], MIN_NAME_PX * (fontScale === "large" ? 1.25 : 1));
        expect.soft(seen.faults, id).toEqual([]);
        expect.soft(seen.between, id).toBe(0);
        expect.soft(seen.layouts, id).toBeLessThanOrEqual(1);
      }
    });

    test("the plate of a long name hides no star, and every star it is near can be tapped", async ({ page }, info) => {
      const only = [
        { login: LONG_LOGIN.slice(0, 39), weight: 2 },
        { login: "sample-510", weight: 1.9 },
        ...Array.from({ length: 26 }, (_, i) => ({ login: `filler-${i}`, weight: 1 })),
      ];
      await openPeople(page, { theme, locale, fontScale, only });
      await page.locator("#people-tab-taste").tap();
      const map = page.getByTestId("taste-constellation");
      await settle(page);
      const chosen = map.locator(".taste-map__detail-main strong");
      const star = (login: string) => map.locator(`.taste-map__node[aria-label*="@${login},"]`);
      const long = only[0]!.login;

      for (const zoom of [1, 1.6, 2.5]) {
        if (zoom > 1) await page.getByTestId("taste-map-zoom-in").tap();
        // The long name first: it is what stays chosen while the chart zooms.
        await star(long).evaluate((el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        await expect(chosen).toHaveText(`@${long}`);
        const { px, ...seen } = await chosenName(page);
        expect.soft(seen, `zoom ${zoom}`).toEqual({ name: `@${long}`, covered: 0, cut: false, hidden: 0 });
        expect.soft(px, `zoom ${zoom}`).toBeGreaterThanOrEqual(MIN_NAME_PX);
      }
      await map.locator(".taste-map__svg").scrollIntoViewIfNeeded();

      // What is really painted: every star looks the same with the plate as without it.
      const stars = await map.locator(".taste-map__svg").evaluate((svg) => {
        const frame = svg.getBoundingClientRect();
        return [...svg.querySelectorAll(".taste-map__node")].flatMap((node) => {
          const { left, top, width: w } = node.querySelector(".taste-map__point")!.getBoundingClientRect();
          const [x, y, r] = [left + w / 2, top + w / 2, w / 2 - 1];
          const inside = x - r > frame.left && x + r < frame.right && y - r > frame.top && y + r < frame.bottom;
          return inside ? [{ x, y, r, name: node.getAttribute("aria-label")! }] : [];
        });
      });
      const plate = map.locator(".taste-map__chosen");
      const shots = [(await page.screenshot({ path: info.outputPath("dense.png"), scale: "css" })).toString("base64")];
      await plate.evaluate((el) => el.setAttribute("visibility", "hidden"));
      shots.push((await page.screenshot({ scale: "css" })).toString("base64"));
      await plate.evaluate((el) => el.removeAttribute("visibility"));
      const { changed, buried } = await page.evaluate(
        async ([images, points]) => {
          const [withPlate, without] = await Promise.all(
            images.map(async (png) => {
              const image = new Image();
              image.src = `data:image/png;base64,${png}`;
              await image.decode();
              const canvas = document.createElement("canvas");
              [canvas.width, canvas.height] = [image.width, image.height];
              const context = canvas.getContext("2d", { willReadFrequently: true })!;
              context.drawImage(image, 0, 0);
              return context.getImageData(0, 0, image.width, image.height);
            }),
          );
          const differs = (x: number, y: number) => {
            const at = (Math.floor(y) * withPlate!.width + Math.floor(x)) * 4;
            return [0, 1, 2].some((i) => Math.abs(withPlate!.data[at + i]! - without!.data[at + i]!) > 8);
          };
          let all = 0;
          for (let y = 0; y < withPlate!.height; y += 1) for (let x = 0; x < withPlate!.width; x += 1) all += Number(differs(x, y));
          return {
            changed: all,
            buried: points
              .filter(({ x, y, r }) => {
                for (let dx = -r; dx <= r; dx += 1) for (let dy = -r; dy <= r; dy += 1) if (Math.hypot(dx, dy) <= r && differs(x + dx, y + dy)) return true;
                return false;
              })
              .map(({ name }) => name),
          };
        },
        [shots, stars] as const,
      );
      console.log(`plate ${width} ${fontScale}: ${changed} pixels, ${stars.length} stars in view, buried ${buried.length}`);
      expect(changed, "the plate is on the screenshot").toBeGreaterThan(200);
      expect(stars.length).toBeGreaterThan(2);
      expect.soft(buried, "stars painted over").toEqual([]);

      const neighbour = (await star("sample-510").locator(".taste-map__point").boundingBox())!;
      await page.touchscreen.tap(neighbour.x + neighbour.width / 2, neighbour.y + neighbour.height / 2);
      await expect(chosen).toHaveText("@sample-510");
      const { px, ...seen } = await chosenName(page);
      expect.soft(seen).toEqual({ name: "@sample-510", covered: 0, cut: false, hidden: 0 });
      expect.soft(px).toBeGreaterThanOrEqual(MIN_NAME_PX);
      await expect(page.locator(".people-view")).toBeVisible();
    });
  });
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
        expect.soft(seen, label).toMatchObject({ name: label, covered: 0, cut: false, hidden: 0 });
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
