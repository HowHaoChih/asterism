// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SUPPORTED_LOCALES,
  type Repo,
  type StarEvent,
  type StarHistoryPoint,
  type Tastemaker,
  type TriageBrief,
} from "@asterism/core";
import { EditorialText } from "../src/components/EditorialText";
import { StarSparkline } from "../src/components/StarSparkline";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { WeeklyDigestModal, type WeeklyDigestState } from "../src/components/WeeklyDigestModal";
import { MESSAGES } from "../src/i18n/messages";
import { RepoRow } from "../src/views/explore/RepoRow";
import { ConstellationGraph } from "../src/views/people/ConstellationGraph";

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const setText = (text: string) => render(<EditorialText>{text}</EditorialText>).container;
const partsOf = (root: ParentNode, selector: string) =>
  [...root.querySelectorAll(selector)].map((el) => el.textContent);

describe("EditorialText", () => {
  it("sets code and bold in type and drops their marks", () => {
    const root = setText("Run `pnpm i` for **fast** installs");
    expect(root.textContent).toBe("Run pnpm i for fast installs");
    expect(root.querySelector("code")!.className).toBe("editorial-inline-code");
    expect(root.querySelector("strong")!.className).toBe(
      "font-semibold text-[var(--ink-primary)]",
    );
    expect(partsOf(root, "code, strong")).toEqual(["pnpm i", "fast"]);
  });

  it("adds no element to plain text", () => {
    expect(setText("Plain * text, 2 * 3").innerHTML).toBe("Plain * text, 2 * 3");
    expect(setText("").innerHTML).toBe("");
  });

  it.each([
    "an `open tick",
    "an **open star",
    "`",
    "``",
    "**",
    "****",
    "`` ` ``` ",
    "a ** b ** c",
    "***three***",
    "*one*",
    "2**8 = 256",
    "f(**a), g(**b)",
    "src/**/*.ts and test/**",
    "` `",
  ])("shows unpaired marks as they are: %s", (text) => {
    const root = setText(text);
    expect(root.textContent).toBe(text);
    expect(root.querySelector("strong")).toBeNull();
  });

  it("keeps the text around an unclosed mark formatted", () => {
    const root = setText("**a `b` and `c");
    expect(root.textContent).toBe("**a b and `c");
    expect(partsOf(root, "code")).toEqual(["b"]);
    expect(root.querySelector("strong")).toBeNull();
  });

  it("allows code inside bold, and leaves stars inside code alone", () => {
    const root = setText("**use `a ** b` now** ok");
    expect(partsOf(root, "strong")).toEqual(["use a ** b now"]);
    expect(partsOf(root, "strong code")).toEqual(["a ** b"]);
  });

  it("closes a longer run of backticks only with an equal one", () => {
    expect(partsOf(setText("``a`b`` c"), "code")).toEqual(["a`b"]);
    expect(partsOf(setText("```sh```"), "code")).toEqual(["sh"]);
  });

  it("closes bold after full-width punctuation", () => {
    expect(partsOf(setText("**注意：**這是`測試`。"), "strong, code")).toEqual(["注意：", "測試"]);
  });

  it.each([
    '<img src=x onerror="alert(1)">',
    "`<script>alert(1)</script>`",
    "**<svg onload=alert(1)>**",
    "[x](javascript:alert(1))",
    "&lt;b&gt;",
  ])("never turns input into markup: %s", (text) => {
    const root = setText(text);
    expect(root.querySelectorAll("*:not(code):not(strong)")).toHaveLength(0);
    expect(root.textContent).toBe(text.replace(/^`|`$|\*\*/g, ""));
  });

  it("has no raw HTML escape hatch", () => {
    const source = readFileSync(resolve(__dirname, "../src/components/EditorialText.tsx"), "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });

  it("stays linear on hostile input", () => {
    // Runs of ever new lengths: none has a partner, so each would search the whole rest.
    const lengths = Array.from({ length: 600 }, (_, i) => "`".repeat(i + 1)).join(" ");
    for (const text of ["`".repeat(200_000), "*".repeat(200_000), "**a ".repeat(50_000), lengths]) {
      const startedAt = performance.now();
      const { container, unmount } = render(<EditorialText>{text}</EditorialText>);
      // Generous for a shared runner; quadratic work on this size takes far longer.
      expect(performance.now() - startedAt).toBeLessThan(3000);
      expect(container.textContent).toBe(text);
      unmount();
    }
  });

  it("hands every literal part to renderText", () => {
    const { container } = render(
      <EditorialText renderText={(text) => text.toUpperCase()}>{"a `b` **c**"}</EditorialText>,
    );
    expect(container.textContent).toBe("A B C");
    expect(partsOf(container, "code, strong")).toEqual(["B", "C"]);
  });

  it("has its styles in both themes", () => {
    const css = readFileSync(resolve(__dirname, "../src/styles/app.css"), "utf8");
    const rule = css.match(/\.editorial-inline-code \{([^}]*)\}/)![1];
    expect(rule).toContain("var(--font-mono)");
    expect(rule).toContain("line-height: 1;");
    // The alias follows the ink of the theme.
    expect(css).toContain("--ink-primary: var(--ink);");
    for (const token of ["--ink", "--surface-active", "--border"]) {
      expect(css.split(`\n  ${token}: `).length - 1, token).toBe(2);
    }
  });
});

const repo: Repo = {
  fullName: "acme/hit-list",
  description: "About `acme`",
  language: "TypeScript",
  stars: 5000,
  topics: [],
  createdAt: "2024-01-01T00:00:00Z",
  pushedAt: "2026-12-01T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/acme/hit-list",
};

describe("where editorial text is used", () => {
  it("formats every section of the drawer brief", () => {
    const brief: TriageBrief = {
      repo: repo.fullName,
      oneLiner: "One `liner`",
      verdict: "caution",
      whyTrending: "Why **now**",
      highlights: ["High `light`"],
      communityBuzz: ["Community **buzz**"],
      libraryComparison: "Like `other`",
      healthSignal: "Few **maintainers**",
      evidence: [],
      mode: "agent",
      generatedAt: "2026-12-20T00:00:00Z",
    };
    render(
      <TriageDrawer
        repo={repo}
        brief={brief}
        starredBy={[]}
        loading={false}
        llmEnabled
        locale="en"
        onClose={() => {}}
        onRefresh={() => {}}
        onDecide={() => {}}
        onUndo={() => {}}
      />,
    );
    const drawer = screen.getByTestId("triage-drawer");
    expect(partsOf(screen.getByTestId("drawer-conclusion"), "code")).toEqual(["liner"]);
    expect(partsOf(screen.getByTestId("drawer-why-trending"), "strong")).toEqual(["now"]);
    expect(partsOf(drawer, "code.editorial-inline-code")).toEqual(["liner", "light", "other", "acme"]);
    expect(partsOf(drawer, "strong")).toEqual(["now", "buzz", "maintainers"]);
    expect(drawer.textContent).not.toMatch(/`|\*\*/);
  });

  it("formats the summary of a row", () => {
    const { container } = render(
      <RepoRow
        {...{
          locale: "en",
          row: {
            repoFullName: repo.fullName,
            repo,
            starredBy: [],
            summary: "A `fast` **list**",
            hasBrief: false,
            kind: "gems",
            emphasis: "normal",
          },
          index: 0,
          isSelected: false,
          onPointerMove: () => {},
          registerRow: () => {},
          onOpenDrawer: () => {},
          onDecide: () => {},
        }}
      />,
    );
    const summary = container.querySelector("[data-row-summary]")!;
    expect(summary.textContent).toBe("A fast list");
    expect(partsOf(summary, "code, strong")).toEqual(["fast", "list"]);
  });

  it("formats the digest and keeps repository names unbroken", async () => {
    const event = (login: string): StarEvent => ({
      login,
      repo: repo.fullName,
      starredAt: "2026-12-19T00:00:00Z",
      starsWhenSeen: 4900,
    });
    const state = {
      config: {
        mode: "live",
        tastemakers: [
          { login: "ann", note: "", weight: 1 },
          { login: "bob", note: "", weight: 1 },
        ],
      },
      events: [event("ann"), event("bob")],
      repos: { [repo.fullName]: repo },
      decisions: {},
      userOrgs: [],
      repoUsageStatus: {},
      releaseRadar: {},
    } as unknown as WeeklyDigestState;
    render(
      <WeeklyDigestModal
        locale="en"
        state={state}
        now={new Date("2026-12-20T12:00:00Z")}
        onClose={() => {}}
      />,
    );
    expect(screen.getByTestId("digest-headline").textContent).toContain("hit-list");
    expect(
      screen.getByTestId("digest-headline").querySelectorAll("[data-unbroken-name]").length,
    ).toBeGreaterThan(0);
    expect(partsOf(document.body, "code.editorial-inline-code")).toContain("acme");
  });
});

const NOW = Date.parse("2026-12-20T12:00:00Z");
const history = (...stars: number[]): StarHistoryPoint[] =>
  stars.map((s, i) => ({
    d: new Date(NOW - (stars.length - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    s,
  }));

describe("StarSparkline days", () => {
  const draw = (points = history(1000, 1100, 1142, 1130), locale: "en" | "ja" = "en") => {
    const view = render(<StarSparkline locale={locale} points={points} now={NOW} />);
    const slider = view.getByRole("slider");
    slider.getBoundingClientRect = () => ({ left: 100, width: 88, top: 0, height: 34 }) as DOMRect;
    const readout = () => view.queryByTestId("star-sparkline-readout")?.textContent ?? null;
    return { ...view, slider, readout };
  };

  it("reads out the day nearest to the pointer and rests again when it leaves", () => {
    const { slider, readout, getByTestId } = draw();
    expect(readout()).toBeNull();
    fireEvent.pointerMove(slider, { clientX: 100 + 56 });
    expect(readout()).toBe("2026-12-191,142+142");
    expect(Number(getByTestId("star-sparkline-point").getAttribute("cx"))).toBe(58);
    fireEvent.pointerMove(slider, { clientX: 100 });
    expect(readout()).toBe("2026-12-171,0000");
    fireEvent.pointerLeave(slider);
    expect(readout()).toBeNull();
  });

  it("stays on the outer days beyond the ends", () => {
    const { slider, readout } = draw();
    fireEvent.pointerMove(slider, { clientX: -500 });
    expect(readout()).toContain("2026-12-17");
    fireEvent.pointerMove(slider, { clientX: 5000 });
    expect(readout()).toContain("2026-12-20");
  });

  it("walks the days with the arrow keys, Home and End", () => {
    const { slider, readout } = draw();
    expect(slider.tabIndex).toBe(0);
    const press = (key: string) => fireEvent.keyDown(slider, { key });
    press("ArrowLeft");
    expect(readout()).toBe("2026-12-191,142+142");
    expect(slider.getAttribute("aria-valuenow")).toBe("3");
    expect(slider.getAttribute("aria-valuetext")).toBe("2026-12-19, Stars: 1,142, +142");
    press("ArrowRight");
    press("ArrowRight");
    expect(readout()).toContain("2026-12-20");
    press("Home");
    press("ArrowLeft");
    expect(readout()).toContain("2026-12-17");
    press("End");
    expect(slider.getAttribute("aria-valuenow")).toBe("4");
    fireEvent.blur(slider);
    expect(readout()).toBeNull();
  });

  it("keeps the first Escape to itself and lets the second one pass", () => {
    const { slider, readout } = draw();
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    // fireEvent returns false when the default was prevented.
    expect(fireEvent.keyDown(slider, { key: "Escape" })).toBe(false);
    expect(readout()).toBeNull();
    expect(fireEvent.keyDown(slider, { key: "Escape" })).toBe(true);
  });

  it("leaves other keys and shortcuts alone", () => {
    const { slider, readout } = draw();
    expect(fireEvent.keyDown(slider, { key: "j" })).toBe(true);
    expect(fireEvent.keyDown(slider, { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(readout()).toBeNull();
  });

  it("drops a picked day that a shorter history does not have", () => {
    const { slider, readout, rerender } = draw();
    fireEvent.keyDown(slider, { key: "End" });
    rerender(<StarSparkline locale="en" points={history(1, 2, 3)} now={NOW} />);
    expect(readout()).toBeNull();
  });

  it("speaks the language of the reader", () => {
    const { slider } = draw(undefined, "ja");
    expect(slider.getAttribute("aria-valuetext")).toBe("2026-12-20, スター数：1,130, +130");
  });

  it("states two different snapshots as a badge, without a curve", () => {
    const { container, getByTestId } = render(
      <StarSparkline locale="en" points={history(100, 142)} now={NOW} />,
    );
    const badge = getByTestId("star-history-badge");
    expect(badge.textContent).toBe("+42 · 2026-12-19 – 2026-12-20");
    expect(badge.getAttribute("aria-label")).toContain("2 recorded snapshots: +42 in total");
    expect(container.querySelector("polyline, [role=slider]")).toBeNull();
  });
});

describe("constellation keyboard", () => {
  const person = (login: string): Tastemaker => ({ login, note: "", weight: 1 });
  const star = (login: string, name: string): StarEvent => ({
    login,
    repo: name,
    starredAt: "2026-06-01T00:00:00Z",
    starsWhenSeen: null,
  });
  const open = () => {
    const view = render(
      <ConstellationGraph
        locale="en"
        me="me"
        tastemakers={[person("ann"), person("bob"), person("cat")]}
        events={[
          star("ann", "x/one"),
          star("ann", "x/two"),
          star("bob", "x/one"),
          star("bob", "x/two"),
          star("cat", "x/three"),
        ]}
        decisions={{ "x/one": { repo: "x/one", decision: "keep", decidedAt: "2026-06-10T00:00:00Z" } }}
        repos={{}}
      />,
    );
    const stars = [...view.container.querySelectorAll<SVGGElement>(".cg-node")];
    stars[0].focus();
    const press = (key: string, init = {}) =>
      fireEvent.keyDown(document.activeElement!, { key, ...init });
    const at = () => stars.indexOf(document.activeElement as unknown as SVGGElement);
    return { ...view, stars, press, at };
  };

  it("lets Tab reach every star, each with a focus ring", () => {
    const { stars } = open();
    expect(stars).toHaveLength(3);
    for (const el of stars) {
      expect(el.getAttribute("tabindex")).toBe("0");
      expect(el.querySelector(".cg-focus")).not.toBeNull();
    }
  });

  it.each([
    ["ArrowRight", [1, 2, 0]],
    ["ArrowDown", [1, 2, 0]],
    ["ArrowLeft", [2, 1, 0]],
    ["ArrowUp", [2, 1, 0]],
  ] as const)("%s walks the stars and wraps around", (key, order) => {
    const { press, at } = open();
    for (const expected of order) {
      // Prevented: the page must not scroll along.
      expect(press(key)).toBe(false);
      expect(at()).toBe(expected);
    }
  });

  it("shows the card of the star the focus moves to", () => {
    const { press, stars, getByTestId } = open();
    press("ArrowRight");
    expect(getByTestId("constellation-card").textContent).toContain(`@${stars[1].dataset.login}`);
  });

  it.each(["Enter", " "])("locks and unlocks with %j", (key) => {
    const { press, stars } = open();
    press("ArrowRight");
    press(key);
    expect(stars[1].getAttribute("aria-pressed")).toBe("true");
    press(key, { repeat: true });
    expect(stars[1].getAttribute("aria-pressed")).toBe("true");
    press(key);
    expect(stars[1].getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the lock while the focus walks on, until Escape", () => {
    const { press, stars, at } = open();
    press("Enter");
    press("ArrowRight");
    expect(stars[0].getAttribute("aria-pressed")).toBe("true");
    press("Escape");
    expect(stars.map((el) => el.getAttribute("aria-pressed"))).toEqual(["false", "false", "false"]);
    expect(at()).toBe(1);
  });

  it("names the focused star even when another one is locked", () => {
    const { press, stars, container } = open();
    press("Enter");
    press("ArrowLeft");
    const label = [...container.querySelectorAll(".cg-label")].find(
      (el) => el.textContent === stars[2].dataset.login,
    );
    expect(label?.getAttribute("opacity")).toBe("1");
  });

  it("leaves shortcuts with modifiers alone", () => {
    const { press, at } = open();
    expect(press("ArrowRight", { altKey: true })).toBe(true);
    expect(at()).toBe(0);
  });

  it("moves the zoomed frame along with the focus", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { press, stars, at, container } = open();
    const svg = container.querySelector("svg.cg-map")!;
    fireEvent.doubleClick(stars[2]);
    stars[2].focus();
    for (let i = 0; i < 3; i++) {
      press("ArrowRight");
      const [x, y, width, height] = svg.getAttribute("viewBox")!.split(" ").map(Number);
      const circle = stars[at()].querySelector("circle")!;
      const [cx, cy] = ["cx", "cy"].map((name) => Number(circle.getAttribute(name)));
      expect(width).toBeLessThan(600);
      expect(cx >= x && cx <= x + width && cy >= y && cy <= y + height).toBe(true);
    }
  });

  it("resets the zoom with one button and hands the focus back to the star", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { stars, at, container, getByTestId, queryByTestId } = open();
    fireEvent.doubleClick(stars[2]);
    const reset = getByTestId("constellation-show-all");
    reset.focus();
    fireEvent.click(reset);
    expect(container.querySelector("svg.cg-map")!.getAttribute("viewBox")).toBe("0 0 600 560");
    expect(queryByTestId("constellation-show-all")).toBeNull();
    expect(at()).toBe(2);
  });
});

it("adds no copy: all locales keep their 1,018 keys", () => {
  for (const locale of SUPPORTED_LOCALES) {
    expect(Object.keys(MESSAGES[locale]), locale).toHaveLength(1018);
  }
});
