// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import type { Decision, StarEvent, Tastemaker } from "@asterism/core";
import { ConstellationGraph } from "../src/views/people/ConstellationGraph";
import {
  EDGE_BOW,
  EDGE_GAP,
  edgeCurve,
  focusViewBox,
} from "../src/views/people/constellationGeometry";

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
  locale: "en" as const,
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

function renderChart(extra: Partial<Parameters<typeof ConstellationGraph>[0]> = {}) {
  const view = render(<ConstellationGraph {...props} {...extra} />);
  const svg = view.container.querySelector("svg.cg-map")!;
  return {
    ...view,
    svg,
    panel: view.getByTestId("constellation-card"),
    node: (login: string) => svg.querySelector(`[data-login="${login}"]`)!,
    edge: (id: string) => svg.querySelector(`[data-edge="${id}"]`)!,
    filter: (name: string) => view.container.querySelector(`[data-filter="${name}"]`)!,
  };
}
const reposIn = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(".cg-repo")].map((el) => el.title);

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("star tracks", () => {
  it("lists what two people share when their line is clicked, and opens it", () => {
    const onOpenRepo = vi.fn();
    const { edge, panel, getByTestId } = renderChart({ onOpenRepo });
    fireEvent.click(edge("ann:bob"));
    expect(getByTestId("constellation-pair").textContent).toBe("@ann × @bob");
    expect(panel.textContent).toContain("2 repos starred by both");
    expect(reposIn(panel)).toEqual(["x/one", "x/two"]);
    fireEvent.click(within(panel).getByTitle("x/two"));
    expect(onOpenRepo).toHaveBeenCalledWith("x/two");
    // The pair is still there when the drawer closes.
    expect(getByTestId("constellation-pair")).toBeTruthy();
  });

  it("explains the lines to the user as well", () => {
    const { edge, panel, getByTestId } = renderChart();
    fireEvent.click(edge("@me:ann"));
    expect(getByTestId("constellation-pair").textContent).toBe("You × @ann");
    expect(panel.textContent).toContain("1 repo you kept or starred too");
    expect(reposIn(panel)).toEqual(["x/one"]);
  });

  it("shows the shared count on hover", () => {
    const { edge, queryByTestId, getByTestId } = renderChart();
    expect(queryByTestId("constellation-count")).toBeNull();
    fireEvent.mouseEnter(edge("ann:bob"));
    expect(getByTestId("constellation-count").textContent).toBe("2");
    fireEvent.mouseLeave(edge("ann:bob"));
    expect(queryByTestId("constellation-count")).toBeNull();
  });

  it("keeps lines 12px wide, below the stars and out of the Tab order", () => {
    const { edge, node } = renderChart();
    const hit = edge("ann:bob");
    expect(hit.getAttribute("stroke-width")).toBe("12");
    expect(hit.hasAttribute("tabindex")).toBe(false);
    expect(hit.closest("[aria-hidden=true]")).not.toBeNull();
    expect(hit.compareDocumentPosition(node("ann"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("reaches the same list from the keyboard, moving the focus there and back", () => {
    const { node, panel, getByTestId } = renderChart();
    fireEvent.keyDown(node("ann"), { key: "Enter" });
    const peer = within(getByTestId("constellation-peers")).getByRole("button", { name: /@bob/ });
    fireEvent.click(peer);
    expect(reposIn(panel)).toEqual(["x/one", "x/two"]);
    expect(document.activeElement).toBe(getByTestId("constellation-back"));
    fireEvent.click(getByTestId("constellation-back"));
    expect(document.activeElement).toBe(
      within(getByTestId("constellation-peers")).getByRole("button", { name: /@bob/ }),
    );
    expect(node("ann").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("resting panel", () => {
  it("names the three strongest contributors, each with one repository", () => {
    const { getByTestId } = renderChart({
      tastemakers: [...props.tastemakers, person("dan")],
      events: [...props.events, star("dan", "x/four")],
    });
    const rows = [...getByTestId("constellation-closest").querySelectorAll("li")];
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelector("[data-avatar]")).not.toBeNull();
    // Both numbers behind the ranking: "0 kept" alone would look like a contradiction.
    expect(rows[0].textContent).toContain("1 overlap · 1 kept");
    expect(rows[2].textContent).toContain("0 overlap · 0 kept");
    expect(rows[0].querySelectorAll(".cg-repo")).toHaveLength(1);
  });

  it("lights the star of a hovered entry and keeps the list in place", () => {
    const { getByTestId, node } = renderChart();
    const [first] = getByTestId("constellation-closest").querySelectorAll("li");
    fireEvent.mouseEnter(first);
    expect(node("ann").getAttribute("opacity")).toBe("1");
    expect(node("cat").getAttribute("opacity")).toBe("0.25");
    expect(getByTestId("constellation-closest")).toBeTruthy();
    fireEvent.mouseLeave(first);
    expect(node("cat").getAttribute("opacity")).toBe("1");
  });
});

describe("what the distance means", () => {
  it("counts stars in common, even when nothing was kept", () => {
    const { getByTestId, node, panel } = renderChart({
      decisions: {},
      events: [...props.events, star("me", "x/one"), star("me", "x/two")],
    });
    expect(getByTestId("constellation-closest").querySelector("li")!.textContent).toContain(
      "2 overlap · 0 kept",
    );
    expect(node("ann").getAttribute("aria-label")).toContain("2 overlap, 0 kept");
    fireEvent.click(node("ann"));
    const stats = [...panel.querySelectorAll("dl > div")].map((el) => [
      el.querySelector("dt")!.textContent,
      el.querySelector("dd")!.textContent,
    ]);
    expect(stats.slice(0, 2)).toEqual([
      ["Overlap", "2"],
      ["Kept", "0"],
    ]);
  });

  it.each([
    ["en", "taste aligns with yours", "Distance: taste match"],
    ["zh-TW", "代表與你的品味越接近", "距離：品味接近度"],
    ["zh-CN", "代表与你的品味越接近", "距离：品味接近度"],
    ["ja", "好みが近い", "距離：好みの近さ"],
    ["ko", "취향이 비슷한", "거리: 취향 유사도"],
  ] as const)("says taste, not contribution (%s)", (locale, subtitle, legend) => {
    const { container } = renderChart({ locale });
    expect(container.textContent).toContain(subtitle);
    expect(container.querySelector(".cg-legend")!.textContent).toContain(legend);
  });
});

describe("legend filters", () => {
  it("fades what does not match to 12% and restores it", () => {
    const { filter, node, edge } = renderChart();
    expect(filter("consensus").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(filter("consensus"));
    expect(filter("consensus").getAttribute("aria-pressed")).toBe("true");
    expect(node("ann").getAttribute("opacity")).toBe("1");
    expect(node("cat").getAttribute("opacity")).toBe("0.12");
    // A faded line no longer takes the pointer.
    expect(edge("ann:bob")).not.toBeNull();
    expect(edge("@me:ann")).toBeNull();
    fireEvent.click(filter("consensus"));
    expect(node("cat").getAttribute("opacity")).toBe("1");
  });

  it("narrows to top contributors", () => {
    const { filter, node } = renderChart();
    fireEvent.click(filter("luminary"));
    expect(node("bob").getAttribute("opacity")).toBe("1");
    expect(node("cat").getAttribute("opacity")).toBe("0.12");
  });

  it("never moves a star", () => {
    const { filter, svg } = renderChart();
    const places = () =>
      [...svg.querySelectorAll("[data-login] > circle:first-child")].map(
        (c) => `${c.getAttribute("cx")},${c.getAttribute("cy")}`,
      );
    const before = places();
    fireEvent.click(filter("affinity"));
    expect(places()).toEqual(before);
  });
});

describe("focus", () => {
  it("frames a double-clicked star and returns on Escape, wherever the focus is", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { node, svg, queryByTestId } = renderChart();
    expect(svg.getAttribute("viewBox")).toBe("0 0 600 560");
    fireEvent.doubleClick(node("cat"));
    expect(Number(svg.getAttribute("viewBox")!.split(" ")[2])).toBeLessThan(600);
    expect(queryByTestId("constellation-show-all")).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(svg.getAttribute("viewBox")).toBe("0 0 600 560");
    expect(queryByTestId("constellation-show-all")).toBeNull();
  });
});

describe("entrance", () => {
  const animate = vi.fn();
  beforeEach(() => {
    animate.mockReset();
    Object.defineProperty(Element.prototype, "animate", { value: animate, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, "animate");
  });
  // A fresh module stands for a fresh page load.
  const load = () => import("../src/views/people/ConstellationGraph");

  it("draws the lines once per session, within 600ms", async () => {
    const first = await load();
    const view = render(<first.ConstellationGraph {...props} />);
    expect(animate).toHaveBeenCalledTimes(3);
    for (const [, timing] of animate.mock.calls) {
      expect(timing.delay + timing.duration).toBeLessThanOrEqual(600);
    }
    view.unmount();
    render(<first.ConstellationGraph {...props} />);
    vi.resetModules();
    const reloaded = await load();
    render(<reloaded.ConstellationGraph {...props} />);
    expect(animate).toHaveBeenCalledTimes(3);
  });

  it("is skipped under reduced motion", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { ConstellationGraph: Graph } = await load();
    render(<Graph {...props} />);
    expect(animate).not.toHaveBeenCalled();
  });
});

describe("edge geometry", () => {
  const center = { x: 0, y: 0 };
  const from = { x: -100, y: -50, radius: 10 };
  const to = { x: 100, y: -50, radius: 20 };

  it("ends a line just outside both stars", () => {
    const { start, end } = edgeCurve(from, to, center);
    expect(Math.hypot(start.x - from.x, start.y - from.y)).toBeCloseTo(from.radius + EDGE_GAP, 1);
    expect(Math.hypot(end.x - to.x, end.y - to.y)).toBeCloseTo(to.radius + EDGE_GAP, 1);
  });

  it("bows away from the centre by 8% of the length, in either direction", () => {
    for (const curve of [edgeCurve(from, to, center), edgeCurve(to, from, center)]) {
      expect(curve.mid.y).toBeCloseTo(-50 - 200 * EDGE_BOW, 0);
    }
  });

  it("frames stars inside the full view, in its proportions", () => {
    const full = { x: 0, y: 0, width: 600, height: 560 };
    const box = focusViewBox([{ x: 580, y: 540 }], full);
    expect(box.x + box.width).toBeLessThanOrEqual(600);
    expect(box.y + box.height).toBeLessThanOrEqual(560.01);
    expect(box.width / box.height).toBeCloseTo(600 / 560, 2);
    expect(focusViewBox([], full)).toEqual(full);
    expect(focusViewBox([{ x: 0, y: 0 }, { x: 600, y: 560 }], full)).toEqual(full);
  });
});
