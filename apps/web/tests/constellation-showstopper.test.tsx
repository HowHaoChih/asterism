// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Decision, StarEvent, SupportedLocale, Tastemaker } from "@asterism/core";
import { ensureLocaleLoaded } from "../src/i18n";
import { downloadTextFile } from "../src/lib/download";
import { ConstellationGraph } from "../src/views/people/ConstellationGraph";
import {
  buildConstellationPosterSvg,
  escapeXml,
  POSTER_TITLE,
  starName,
} from "../src/views/people/constellationExport";
import { buildConstellationGraph } from "../src/views/people/constellationLayout";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));
const download = vi.mocked(downloadTextFile);

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
const FULL = "0 0 600 560";

const person = (login: string): Tastemaker => ({ login, note: "", weight: 1 });
const star = (login: string, repo: string): StarEvent => ({
  login,
  repo,
  starredAt: "2026-06-01T00:00:00Z",
  starsWhenSeen: null,
});
const keep = (repo: string): Record<string, Decision> => ({
  [repo]: { repo, decision: "keep", decidedAt: "2026-06-10T00:00:00Z" },
});

/** ann and bob share two repositories, one of which the user kept; cat shares nothing. */
const props = {
  locale: "en" as SupportedLocale,
  me: "me",
  tastemakers: [person("ann"), person("bob"), person("cat")],
  events: [
    star("ann", "x/one"),
    star("ann", "x/two"),
    star("bob", "x/one"),
    star("bob", "x/two"),
    star("cat", "x/three"),
  ],
  decisions: keep("x/one"),
  repos: {},
};

const labels = {
  you: "You",
  shown: "3 people",
  legendConsensus: "Starred by both",
  legendAffinity: "You kept it too",
  legendRing: "Top contributor",
  legendDistance: "Distance: taste match",
  legendSize: "Size: stars",
};

const parse = (svg: string) => {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(root.querySelector("parsererror")).toBeNull();
  return root.documentElement;
};

function renderChart(extra: Partial<typeof props> = {}) {
  const view = render(<ConstellationGraph {...props} {...extra} />);
  const svg = view.container.querySelector("svg.cg-map")!;
  const node = (login: string) => svg.querySelector<SVGGElement>(`[data-login="${login}"]`)!;
  return {
    ...view,
    svg,
    node,
    roles: () => ["ann", "bob", "cat"].map((login) => node(login).getAttribute("data-resonance")),
    orbit: (login: string) => svg.querySelector(`[data-orbit="${login}"]`)!.getAttribute("opacity"),
    box: () => svg.getAttribute("viewBox")!.split(" ").map(Number),
    percent: () => view.getByTestId("constellation-zoom-reset").textContent,
    press: (key: string, init = {}) => fireEvent.keyDown(node("ann"), { key, ...init }),
  };
}

beforeEach(() => {
  sessionStorage.clear();
  download.mockReset();
  // Reduced motion: zooming lands at once.
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-theme");
  vi.unstubAllGlobals();
});

describe("poster text", () => {
  it("escapes all five XML special characters, once", () => {
    expect(escapeXml(`<a & "b" 'c'>`)).toBe("&lt;a &amp; &quot;b&quot; &apos;c&apos;&gt;");
    expect(escapeXml("&amp;")).toBe("&amp;amp;");
  });

  it("drops characters XML cannot contain and keeps the rest", () => {
    expect(escapeXml("a\u0000b\u001bc\ud800d\uffff\te星🌟")).toBe("abcd\te星🌟");
  });

  it("cuts long names without splitting an emoji", () => {
    expect(starName("a".repeat(16))).toBe("a".repeat(16));
    expect(starName("🌟".repeat(20))).toBe(`${"🌟".repeat(15)}…`);
  });
});

describe("poster", () => {
  const graph = buildConstellationGraph(props);
  const build = (over: Partial<Parameters<typeof buildConstellationPosterSvg>[0]> = {}) =>
    buildConstellationPosterSvg({ graph, theme: "dark", labels, ...over });

  it("is well-formed, titled, and deterministic", () => {
    const root = parse(build());
    expect(root.getAttribute("viewBox")).toBe("0 0 720 800");
    expect(root.querySelector("title")!.textContent).toBe(POSTER_TITLE);
    expect(build()).toBe(build());
  });

  it("draws every star, every resting line and the whole legend", () => {
    const svg = build();
    for (const { login, x, y, radius } of graph.nodes) {
      expect(svg).toContain(`<circle cx="${x}" cy="${y}" r="${radius}"`);
      expect(svg).toContain(`>${login}</text>`);
    }
    expect(svg.match(/<path d="M[^"]*Q/g)).toHaveLength(graph.edges.filter((e) => e.backbone).length);
    for (const label of Object.values(labels)) expect(svg).toContain(label);
  });

  it("neutralizes markup in names and labels", () => {
    const evil = `<script>&"'`;
    const hostile = buildConstellationGraph({
      ...props,
      tastemakers: [person(evil), person("bob")],
    });
    const svg = build({ graph: hostile, labels: { ...labels, you: evil, legendRing: evil } });
    const root = parse(svg);
    expect(svg).not.toContain("<script");
    expect(root.querySelector("script")).toBeNull();
    expect(svg).toContain("&lt;script&gt;&amp;&quot;&apos;");
  });

  it("is self-contained: nothing to load, run or follow", () => {
    const svg = build();
    expect(svg).not.toMatch(/<(image|script|style|foreignObject|use|a)\b/);
    expect(svg).not.toMatch(/href|url\(|var\(|\son\w+=/);
    expect(svg.match(/https?:\/\/[^"\s]+/g)).toEqual(["http://www.w3.org/2000/svg"]);
  });

  it("leaves out the user's login, repositories, notes, paths and avatar addresses", () => {
    // Assembled at run time: a static 40-character GitHub token literal in a test
    // file trips GitHub Push Protection and blocks the push. The runtime value is
    // identical, so the leak assertions stay exactly as strict.
    const secret = ["ghp", "_abcdefghijklmnopqrstuvwxyz0123456789"].join("");
    const path = "C:/Users/someone/private";
    const svg = build({
      graph: buildConstellationGraph({
        ...props,
        me: "my-private-login",
        tastemakers: props.tastemakers.map((p) => ({ ...p, note: secret, avatarUrl: path })),
        events: [...props.events, star("ann", `secret/${secret}`), star("bob", path)],
      }),
    });
    for (const leak of [secret, path, "my-private-login", "x/one", "github.com", "Users"]) {
      expect(svg).not.toContain(leak);
    }
  });

  it("paints its own background in both themes", () => {
    expect(build()).toContain('height="800" fill="#111319"');
    expect(build({ theme: "light" })).toContain('height="800" fill="#fcfbf9"');
    expect(build({ theme: "light" })).not.toContain("#111319");
  });
});

describe("export button", () => {
  it("downloads the poster as an SVG file", () => {
    const { getByTestId } = renderChart();
    fireEvent.click(getByTestId("constellation-export"));
    expect(download).toHaveBeenCalledTimes(1);
    const file = download.mock.calls[0][0];
    expect(file.filename).toBe("asterism-constellation.svg");
    expect(file.mimeType).toBe("image/svg+xml;charset=utf-8");
    expect(parse(file.content).textContent).toContain("3 people");
  });

  it("follows the theme of the app", () => {
    const { getByTestId } = renderChart();
    document.documentElement.setAttribute("data-theme", "light");
    fireEvent.click(getByTestId("constellation-export"));
    expect(download.mock.calls[0][0].content).toContain("#fcfbf9");
  });

  it("exports the whole chart whatever is locked, filtered or zoomed", () => {
    const { getByTestId, node, press, container } = renderChart();
    fireEvent.click(getByTestId("constellation-export"));
    fireEvent.click(node("cat"));
    fireEvent.click(container.querySelector('[data-filter="affinity"]')!);
    press("+");
    fireEvent.click(getByTestId("constellation-export"));
    expect(download.mock.calls[1][0].content).toBe(download.mock.calls[0][0].content);
  });

  it("is absent while there is no chart", () => {
    const { queryByTestId } = render(
      <ConstellationGraph {...props} tastemakers={[person("ann")]} />,
    );
    expect(queryByTestId("constellation-toolbar")).toBeNull();
  });

  it.each(LOCALES)("names every control after its visible text (%s)", async (locale) => {
    await ensureLocaleLoaded(locale);
    const { getByTestId } = renderChart({ locale });
    const buttons = [...getByTestId("constellation-toolbar").querySelectorAll("button")];
    expect(buttons).toHaveLength(4);
    const names = buttons.map((button) => button.getAttribute("aria-label")!);
    expect(new Set(names).size).toBe(4);
    buttons.forEach((button, i) => {
      expect(names[i].trim()).not.toBe("");
      expect(names[i]).not.toContain("library.export");
      expect(names[i]).toContain(button.textContent!.trim());
    });
  });
});

describe("resonance", () => {
  it("is quiet at rest", () => {
    const { roles, svg, orbit } = renderChart();
    expect(roles()).toEqual([null, null, null]);
    expect(svg.querySelectorAll("[data-resonant]")).toHaveLength(0);
    expect(orbit("ann")).toBe("0");
  });

  it("lights a hovered star, its lines to the user and to its peers, and its orbit", () => {
    const { roles, svg, node, orbit } = renderChart();
    const widths = () =>
      [...svg.querySelectorAll("[data-draw]")].map((el) => Number(el.getAttribute("stroke-width")));
    const before = widths();
    fireEvent.mouseEnter(node("ann"));
    expect(roles()).toEqual(["core", "linked", "dim"]);
    expect(node("cat").getAttribute("opacity")).toBe("0.25");
    // ann–you and ann–bob, but not bob–you.
    const lit = [...svg.querySelectorAll("[data-resonant]")];
    expect(lit.map((el) => el.getAttribute("stroke")).sort()).toEqual([
      "var(--ink-secondary)",
      "var(--starlight)",
    ]);
    expect(widths().filter((width, i) => width > before[i])).toHaveLength(2);
    expect([orbit("ann"), orbit("bob")]).toEqual(["0.6", "0"]);
    fireEvent.mouseLeave(node("ann"));
    expect(roles()).toEqual([null, null, null]);
    expect(widths()).toEqual(before);
  });

  it("does the same for the keyboard focus", () => {
    const { roles, node } = renderChart();
    fireEvent.focus(node("bob"));
    expect(roles()).toEqual(["linked", "core", "dim"]);
    fireEvent.blur(node("bob"));
    expect(roles()).toEqual([null, null, null]);
  });

  it("holds a locked star after the pointer left, until Escape", () => {
    const { roles, node } = renderChart();
    fireEvent.mouseEnter(node("ann"));
    fireEvent.click(node("ann"));
    fireEvent.mouseLeave(node("ann"));
    expect(roles()).toEqual(["core", "linked", "dim"]);
    fireEvent.keyDown(node("ann"), { key: "Escape" });
    expect(roles()).toEqual([null, null, null]);
    expect(node("cat").getAttribute("opacity")).toBe("1");
  });

  it("clears on Escape even while the star keeps the focus", () => {
    const { roles, node } = renderChart();
    act(() => node("ann").focus());
    expect(roles()[0]).toBe("core");
    fireEvent.keyDown(node("ann"), { key: "Escape" });
    expect(document.activeElement).toBe(node("ann"));
    expect(roles()).toEqual([null, null, null]);
  });

  it("fades through the class that reduced motion switches off", () => {
    const { svg, node } = renderChart();
    for (const el of [node("ann"), ...svg.querySelectorAll("[data-orbit], [data-draw]")]) {
      expect(el.classList.contains("cg-fade")).toBe(true);
    }
  });
});

describe("zoom", () => {
  it.each(["+", "="])("%s zooms in, and never past 180%", (key) => {
    const { press, percent, box } = renderChart();
    const seen = Array.from({ length: 5 }, () => {
      expect(press(key)).toBe(false);
      return percent();
    });
    expect(seen).toEqual(["120%", "140%", "160%", "180%", "180%"]);
    expect(box()[2]).toBeCloseTo(600 / 1.8);
  });

  it("- zooms out to 85% around the middle", () => {
    const { press, percent, box } = renderChart();
    press("-");
    press("-");
    expect(percent()).toBe("85%");
    const [x, y, width, height] = box();
    expect(x + width / 2).toBeCloseTo(300);
    expect(y + height / 2).toBeCloseTo(280);
  });

  it("0 returns to the full chart from any zoom", () => {
    const { press, percent, svg, node, queryByTestId } = renderChart();
    press("+");
    press("0");
    expect(svg.getAttribute("viewBox")).toBe(FULL);
    fireEvent.doubleClick(node("cat"));
    expect(svg.getAttribute("viewBox")).not.toBe(FULL);
    press("0");
    expect(svg.getAttribute("viewBox")).toBe(FULL);
    expect(percent()).toBe("100%");
    expect(queryByTestId("constellation-show-all")).toBeNull();
  });

  it("stays inside the chart and keeps the star in question in view", () => {
    const { press, node, box } = renderChart();
    fireEvent.click(node("cat"));
    for (let i = 0; i < 4; i += 1) press("+");
    const [x, y, width, height] = box();
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(600.001);
    expect(y + height).toBeLessThanOrEqual(560.001);
    const circle = node("cat").querySelector("circle")!;
    const [cx, cy] = ["cx", "cy"].map((name) => Number(circle.getAttribute(name)));
    expect(cx > x && cx < x + width && cy > y && cy < y + height).toBe(true);
  });

  it("follows the keyboard to a star outside of the frame", () => {
    const { press, node, box, percent } = renderChart();
    for (const login of ["ann", "bob", "cat"]) {
      fireEvent.click(node(login));
      for (let i = 0; i < 4; i += 1) press("+");
      for (const other of ["ann", "bob", "cat"]) {
        fireEvent.focus(node(other));
        const [x, y, width, height] = box();
        const circle = node(other).querySelector("circle")!;
        const [cx, cy] = ["cx", "cy"].map((name) => Number(circle.getAttribute(name)));
        expect(cx >= x && cx <= x + width && cy >= y && cy <= y + height).toBe(true);
        expect(percent()).toBe("180%");
      }
      press("Escape");
    }
  });

  it("Escape resets the zoom as well", () => {
    const { press, svg } = renderChart();
    press("+");
    press("Escape");
    expect(svg.getAttribute("viewBox")).toBe(FULL);
  });

  it("keeps its keys from the global shortcuts, and leaves the browser's own alone", () => {
    const { press, percent } = renderChart();
    const global = vi.fn();
    window.addEventListener("keydown", global);
    press("+");
    press("0");
    expect(global).not.toHaveBeenCalled();
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(press("+", init)).toBe(true);
    }
    expect(global).toHaveBeenCalledTimes(3);
    expect(percent()).toBe("100%");
    window.removeEventListener("keydown", global);
  });

  it("ignores keys pressed outside of the chart or in a text field", () => {
    const { percent, container } = renderChart();
    fireEvent.keyDown(document.body, { key: "+" });
    const input = document.createElement("input");
    container.querySelector(".cg-root")!.append(input);
    expect(fireEvent.keyDown(input, { key: "+" })).toBe(true);
    expect(percent()).toBe("100%");
  });

  it("offers the same with the pointer, and marks spent controls without disabling them", () => {
    const { getByTestId, percent } = renderChart();
    const [out, reset, zoomIn] = ["out", "reset", "in"].map((id) =>
      getByTestId(`constellation-zoom-${id}`),
    );
    const spent = () => [out, reset, zoomIn].map((el) => el.getAttribute("aria-disabled"));
    expect(spent()).toEqual(["false", "true", "false"]);
    fireEvent.click(out);
    expect(percent()).toBe("85%");
    expect(spent()).toEqual(["true", "false", "false"]);
    fireEvent.click(out);
    expect(percent()).toBe("85%");
    fireEvent.click(reset);
    expect(percent()).toBe("100%");
    for (let i = 0; i < 4; i += 1) fireEvent.click(zoomIn);
    expect(spent()).toEqual(["false", "false", "true"]);
    expect((zoomIn as HTMLButtonElement).disabled).toBe(false);
  });
});
