// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { buildTopicGalaxyGraph } from "../../../packages/core/src/topicGraph.ts";
import {
  TOPIC_GALAXY_COPY,
  TopicGalaxyCanvas,
  topicGalaxyCopy,
  type TopicGalaxyCanvasProps,
  type TopicGalaxyNodeView,
  type TopicGalaxyView,
} from "../src/components/TopicGalaxyCanvas";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const node = (id: string, x: number, y: number, more: Partial<TopicGalaxyNodeView> = {}) => ({
  id,
  label: id,
  repoCount: 4,
  degree: 1,
  clusterIndex: 0,
  isBridge: false,
  x,
  y,
  radius: 16,
  sampleRepos: [`acme/${id}`],
  ...more,
});

/** rust - cli - mcp - agents, and "lonely" on its own. */
const GRAPH: TopicGalaxyView = {
  nodes: [
    node("rust", 200, 200, { label: "Rust", repoCount: 9 }),
    node("cli", 400, 300, { isBridge: true, degree: 2, clusterIndex: 1 }),
    node("mcp", 600, 300, { degree: 2, clusterIndex: 2 }),
    node("agents", 800, 400, { repoCount: 1, clusterIndex: 2 }),
    node("lonely", 500, 560, { degree: 0, clusterIndex: 4, sampleRepos: [] }),
  ],
  edges: [
    { source: "cli", target: "rust", weight: 4, jaccard: 0.5 },
    { source: "cli", target: "mcp", weight: 2, jaccard: 0.3 },
    { source: "agents", target: "mcp", weight: 1, jaccard: 0.2 },
  ],
  bridgeTopics: ["cli"],
  totalReposAnalyzed: 42,
};

const EMPTY: TopicGalaxyView = { nodes: [], edges: [], bridgeTopics: [], totalReposAnalyzed: 0 };

const renderCanvas = (props: Partial<TopicGalaxyCanvasProps> = {}) =>
  render(<TopicGalaxyCanvas graph={GRAPH} locale="en" onSelectTopic={() => {}} {...props} />);

const stars = () => [...document.querySelectorAll<SVGGElement>("[data-topic]")];
const star = (id: string) => stars().find((s) => s.dataset.topic === id)!;
const lines = () => [...document.querySelectorAll<SVGLineElement>("[data-edge]")];
const starStates = () => Object.fromEntries(stars().map((s) => [s.dataset.topic, s.dataset.state]));
const lineStates = () => Object.fromEntries(lines().map((l) => [l.dataset.edge, l.dataset.state]));
const pressed = () => stars().filter((s) => s.getAttribute("aria-pressed") === "true").map((s) => s.dataset.topic);
const detail = () => screen.getByTestId("topic-galaxy-detail");

describe("chart", () => {
  it("explains an empty library and draws no chart", () => {
    renderCanvas({ graph: EMPTY });
    expect(screen.getByTestId("topic-galaxy-empty").textContent).toBe(TOPIC_GALAXY_COPY.en.empty);
    expect(screen.queryByTestId("topic-galaxy-chart")).toBeNull();
  });

  it("draws every topic and link on a 1000 by 620 chart", () => {
    renderCanvas();
    expect(screen.getByTestId("topic-galaxy-chart").getAttribute("viewBox")).toBe("0 0 1000 620");
    expect(stars()).toHaveLength(5);
    expect(lines()).toHaveLength(3);
    expect(screen.getByTestId("topic-galaxy-summary").textContent).toBe("5 topics from 42 projects");
  });

  it("draws stronger links thicker", () => {
    renderCanvas();
    const widths = lines().map((line) => Number(line.getAttribute("stroke-width")));
    expect(widths[0]).toBeGreaterThan(widths[1]);
    expect(widths[1]).toBeGreaterThan(widths[2]);
  });

  it("skips links to unknown topics and topics without a position", () => {
    renderCanvas({
      graph: {
        ...GRAPH,
        nodes: [...GRAPH.nodes, node("nowhere", NaN, 10)],
        edges: [...GRAPH.edges, { source: "rust", target: "ghost", weight: 1, jaccard: 1 }],
      },
    });
    expect(stars()).toHaveLength(5);
    expect(lines()).toHaveLength(3);
    expect(document.body.innerHTML).not.toContain("NaN");
  });

  it("marks bridge topics by shape, name and badge, not by colour alone", () => {
    renderCanvas();
    expect(screen.getAllByTestId("topic-galaxy-bridge-rings")).toHaveLength(1);
    expect(within(star("cli") as unknown as HTMLElement).getByTestId("topic-galaxy-bridge-rings")).toBeTruthy();
    expect(star("cli").getAttribute("aria-label")).toContain("Bridge topic");
    expect(star("rust").getAttribute("aria-label")).not.toContain("Bridge topic");
    fireEvent.click(star("cli"));
    expect(screen.getByTestId("topic-galaxy-bridge-badge").textContent).toBe("Bridge topic");
  });

  it("renders what the core engine produces", () => {
    const graph = buildTopicGalaxyGraph([
      { fullName: "a/a", topics: ["cli", "wasm"], language: "Rust" },
      { fullName: "b/b", topics: ["cli"], language: "Rust" },
    ]);
    renderCanvas({ graph });
    expect(stars().map((s) => s.dataset.topic)).toEqual(["cli", "rust", "wasm"]);
    expect(lines()).toHaveLength(3);
  });
});

describe("selection", () => {
  it("lights the topic, its links and its neighbours, and dims the rest", () => {
    renderCanvas();
    expect(new Set(Object.values(starStates()))).toEqual(new Set(["rest"]));
    fireEvent.click(star("cli"));
    expect(starStates()).toEqual({
      rust: "lit",
      cli: "selected",
      mcp: "lit",
      agents: "dim",
      lonely: "dim",
    });
    expect(lineStates()).toEqual({ "cli rust": "lit", "cli mcp": "lit", "agents mcp": "dim" });
    expect(Number(star("agents").getAttribute("opacity"))).toBeLessThan(0.5);
    expect(star("mcp").getAttribute("opacity")).toBe("1");
  });

  it("clears on a second click and on a click on the sky", () => {
    renderCanvas();
    fireEvent.click(star("cli"));
    fireEvent.click(star("cli"));
    expect(pressed()).toEqual([]);
    fireEvent.click(star("mcp"));
    fireEvent.click(screen.getByTestId("topic-galaxy-chart"));
    expect(pressed()).toEqual([]);
  });

  it("describes the topic: projects, neighbours by strength and samples", () => {
    renderCanvas();
    fireEvent.click(star("cli"));
    expect(detail().textContent).toContain("4 projects");
    expect(detail().textContent).toContain("Group 2");
    expect(screen.getByTestId("topic-galaxy-neighbours").textContent).toBe("Linked topics Rust, mcp");
    expect(screen.getByTestId("topic-galaxy-samples").textContent).toBe("Sample projects acme/cli");
  });

  it("says so when a topic has no neighbours or samples", () => {
    renderCanvas();
    fireEvent.click(star("lonely"));
    expect(screen.getByTestId("topic-galaxy-neighbours").textContent).toBe("No linked topics");
    expect(screen.queryByTestId("topic-galaxy-samples")).toBeNull();
  });

  it("folds long neighbour lists and keeps the full list in the tooltip", () => {
    const ids = Array.from({ length: 9 }, (_, i) => `n${i}`);
    renderCanvas({
      graph: {
        ...GRAPH,
        nodes: [node("hub", 500, 300), ...ids.map((id, i) => node(id, 100 + i * 80, 100))],
        edges: ids.map((id) => ({ source: "hub", target: id, weight: 1, jaccard: 0.1 })),
      },
    });
    fireEvent.click(star("hub"));
    const line = screen.getByTestId("topic-galaxy-neighbours");
    expect(line.textContent).toBe("Linked topics n0, n1, n2, n3, n4, n5 · 3 more");
    expect(line.title).toBe(ids.join(", "));
  });

  it("keeps the detail strip at a fixed height", () => {
    renderCanvas();
    const before = detail().className;
    expect(before).toMatch(/(^|\s)h-\[\d+px\]/);
    fireEvent.click(star("cli"));
    expect(detail().className).toBe(before);
  });

  it("forgets a selected topic that leaves the library", () => {
    const { rerender } = renderCanvas();
    fireEvent.click(star("lonely"));
    rerender(
      <TopicGalaxyCanvas graph={{ ...GRAPH, nodes: GRAPH.nodes.slice(0, 4) }} locale="en" />,
    );
    expect(pressed()).toEqual([]);
    expect(stars().filter((s) => s.getAttribute("tabindex") === "0")).toHaveLength(1);
  });
});

describe("filter", () => {
  it("reports the topic id, not its label", () => {
    const onSelectTopic = vi.fn();
    renderCanvas({ onSelectTopic });
    fireEvent.click(star("rust"));
    expect(onSelectTopic).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("topic-galaxy-filter"));
    expect(onSelectTopic.mock.calls).toEqual([["rust"]]);
  });

  it("offers no filter without a handler or a selection", () => {
    const { rerender } = renderCanvas();
    expect(screen.queryByTestId("topic-galaxy-filter")).toBeNull();
    rerender(<TopicGalaxyCanvas graph={GRAPH} />);
    fireEvent.click(star("rust"));
    expect(screen.queryByTestId("topic-galaxy-filter")).toBeNull();
  });
});

describe("keyboard", () => {
  it("is a single tab stop that follows the selection", () => {
    renderCanvas();
    const stops = () => stars().filter((s) => s.getAttribute("tabindex") === "0").map((s) => s.dataset.topic);
    expect(stops()).toEqual(["rust"]);
    fireEvent.click(star("mcp"));
    expect(stops()).toEqual(["mcp"]);
  });

  it.each([
    ["ArrowRight", "cli"],
    ["ArrowDown", "cli"],
    ["ArrowLeft", "lonely"],
    ["ArrowUp", "lonely"],
  ])("%s selects and focuses %s from the first topic", (key, expected) => {
    renderCanvas();
    star("rust").focus();
    fireEvent.keyDown(star("rust"), { key });
    expect(pressed()).toEqual([expected]);
    expect(document.activeElement).toBe(star(expected));
    expect(star(expected).dataset.state).toBe("selected");
  });

  it("wraps from the last topic to the first", () => {
    renderCanvas();
    fireEvent.keyDown(star("lonely"), { key: "ArrowRight" });
    expect(pressed()).toEqual(["rust"]);
  });

  it("toggles with Enter and Space", () => {
    renderCanvas();
    fireEvent.keyDown(star("cli"), { key: "Enter" });
    expect(pressed()).toEqual(["cli"]);
    fireEvent.keyDown(star("cli"), { key: " " });
    expect(pressed()).toEqual([]);
  });

  it("clears with Escape, returns the focus and leaves a second Escape to the host", () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <TopicGalaxyCanvas graph={GRAPH} onSelectTopic={() => {}} />
      </div>,
    );
    fireEvent.click(star("cli"));
    const filter = screen.getByTestId("topic-galaxy-filter");
    filter.focus();
    fireEvent.keyDown(filter, { key: "Escape" });
    expect(pressed()).toEqual([]);
    expect(document.activeElement).toBe(star("cli"));
    expect(onKeyDown).not.toHaveBeenCalled();
    fireEvent.keyDown(star("cli"), { key: "Escape" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("leaves other keys and browser shortcuts alone", () => {
    renderCanvas();
    for (const init of [{ key: "j" }, { key: "ArrowRight", altKey: true }]) {
      const event = createEvent.keyDown(star("rust"), init);
      fireEvent(star("rust"), event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(pressed()).toEqual([]);
  });
});

describe("languages and names", () => {
  it.each(LOCALES)("speaks %s", (locale) => {
    const copy = TOPIC_GALAXY_COPY[locale];
    renderCanvas({ locale });
    expect(screen.getByRole("heading").textContent).toBe(copy.title);
    expect(detail().textContent).toContain(copy.hint);
    fireEvent.click(star("cli"));
    expect(screen.getByTestId("topic-galaxy-filter").textContent).toBe(copy.filter);
    expect(detail().textContent).toContain(copy.repos(4));
  });

  it("has the same complete set of texts in all five languages", () => {
    expect(Object.keys(TOPIC_GALAXY_COPY).sort()).toEqual([...LOCALES].sort());
    const keys = Object.keys(TOPIC_GALAXY_COPY.en).sort();
    for (const locale of LOCALES) {
      const copy = TOPIC_GALAXY_COPY[locale];
      expect(Object.keys(copy).sort()).toEqual(keys);
      expect(Object.values(copy).every((v) => typeof v === "function" || v.trim() !== "")).toBe(true);
    }
  });

  it("falls back to English for unknown languages", () => {
    for (const locale of ["fr", "", undefined, "constructor"]) {
      expect(topicGalaxyCopy(locale)).toBe(TOPIC_GALAXY_COPY.en);
    }
  });

  it("uses the singular in English", () => {
    renderCanvas();
    expect(star("agents").getAttribute("aria-label")).toBe("agents, 1 project, 1 linked topic");
  });

  it.each(LOCALES)("starts every accessible name with the visible label in %s (WCAG 2.5.3)", (locale) => {
    renderCanvas({ locale });
    for (const s of stars()) {
      const name = s.nextElementSibling!;
      expect(name.getAttribute("aria-hidden")).toBe("true");
      expect(s.getAttribute("aria-label")!.startsWith(name.textContent!)).toBe(true);
    }
    fireEvent.click(star("rust"));
    const button = screen.getByTestId("topic-galaxy-filter");
    expect(button.getAttribute("aria-label")!.startsWith(button.textContent!)).toBe(true);
  });
});

describe("safety and layout", () => {
  it("renders hostile names as plain text", () => {
    const hostile = `<img src=x onerror="alert(1)">`;
    renderCanvas({
      graph: { ...GRAPH, nodes: [node("x", 500, 300, { label: hostile, sampleRepos: [hostile] })], edges: [] },
    });
    fireEvent.click(star("x"));
    expect(document.querySelector("img")).toBeNull();
    expect(detail().textContent).toContain(hostile);
  });

  it("shortens long names on the chart but not in the detail strip", () => {
    const long = "a-very-long-topic-name-that-goes-on";
    renderCanvas({ graph: { ...GRAPH, nodes: [node(long, 500, 300)], edges: [] } });
    expect(star(long).nextElementSibling!.textContent).toBe("a-very-long-topic…");
    fireEvent.click(star(long));
    expect(detail().querySelector("strong")!.textContent).toBe(long);
  });

  it("scales with its container instead of forcing a width", () => {
    renderCanvas();
    const chart = screen.getByTestId("topic-galaxy-chart");
    expect(chart.hasAttribute("width")).toBe(false);
    expect(chart.getAttribute("class")).toContain("w-full");
    expect(screen.getByTestId("topic-galaxy").className).toContain("min-w-0");
  });

  it("uses no raw HTML, hard-coded colours or extra dependencies", () => {
    const source = readFileSync(
      resolve(import.meta.dirname, "../src/components/TopicGalaxyCanvas.tsx"),
      "utf8",
    );
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect([...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1])).toEqual(["react"]);
  });
});
