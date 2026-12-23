// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";
import type { Decision, Repo, StarEvent, SupportedLocale, Tastemaker } from "@asterism/core";
import { ConstellationGraph } from "../src/views/people/ConstellationGraph";
import { TasteTimeline } from "../src/views/people/TasteTimeline";
import {
  buildConstellationGraph,
  buildTasteTimeline,
  MAX_CONSTELLATION_NODES,
  ME_NODE_ID,
  OUTER_ORBIT,
  type ConstellationGraphData,
} from "../src/views/people/constellationLayout";

afterEach(cleanup);

const person = (login: string, weight = 1): Tastemaker => ({ login, note: "", weight });
const star = (login: string, repo: string, starredAt = "2026-06-01T00:00:00Z"): StarEvent => ({
  login,
  repo,
  starredAt,
  starsWhenSeen: null,
});
const decide = (
  repo: string,
  decision: "keep" | "skip" = "keep",
  decidedAt = "2026-06-10T00:00:00Z",
): Record<string, Decision> => ({ [repo]: { repo, decision, decidedAt } });
const makeRepo = (fullName: string, topics: string[] = [], language = "", stars = 0): Repo => ({
  fullName,
  description: "",
  language,
  stars,
  topics,
  createdAt: "",
  pushedAt: "",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});
const repoMap = (...list: Repo[]) => Object.fromEntries(list.map((r) => [r.fullName, r]));

const empty = { decisions: {}, repos: {} };
const orbitOf = (graph: ConstellationGraphData, login: string) => {
  const node = graph.nodes.find((n) => n.login === login)!;
  return Math.hypot(node.x - graph.center.x, node.y - graph.center.y);
};

/** `people` accounts with overlapping, uneven star lists. */
function crowd(people: number, starsOf: (i: number) => number) {
  const tastemakers = Array.from({ length: people }, (_, i) => person(`user-${i}`));
  const events = tastemakers.flatMap((t, i) =>
    Array.from({ length: starsOf(i) }, (_, k) => star(t.login, `org/repo-${(i * 3 + k) % 40}`)),
  );
  return { me: "me", tastemakers, events, decisions: decide("org/repo-6"), repos: {} };
}

describe("buildConstellationGraph", () => {
  it("is deterministic and independent of input order", () => {
    const input = crowd(30, (i) => (i * 7) % 13);
    const first = buildConstellationGraph(input);
    expect(buildConstellationGraph(input)).toEqual(first);
    expect(
      buildConstellationGraph({
        ...input,
        tastemakers: [...input.tastemakers].reverse(),
        events: [...input.events].reverse(),
      }),
    ).toEqual(first);
  });

  it("never calls Math.random", () => {
    const random = vi.spyOn(Math, "random");
    buildConstellationGraph(crowd(24, (i) => i));
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it.each([
    ["uneven crowd", crowd(40, (i) => (i * 7) % 13)],
    ["identical contributors", crowd(24, () => 40)],
    ["identical mid-size group", crowd(12, () => 40)],
    ["nobody has any stars", crowd(24, () => 0)],
    ["one leader", crowd(24, (i) => (i === 0 ? 40 : 1))],
    ["a pair", crowd(2, () => 5)],
  ])("keeps stars inside the viewBox and apart from each other: %s", (_, input) => {
    const { nodes, width, height, center } = buildConstellationGraph(input);
    expect(nodes.length).toBe(Math.min(input.tastemakers.length, MAX_CONSTELLATION_NODES));
    nodes.forEach((a, i) => {
      expect(a.x - a.radius).toBeGreaterThanOrEqual(0);
      expect(a.y - a.radius).toBeGreaterThanOrEqual(0);
      expect(a.x + a.radius).toBeLessThanOrEqual(width);
      expect(a.y + a.radius).toBeLessThanOrEqual(height);
      expect(Math.hypot(a.x - center.x, a.y - center.y)).toBeGreaterThan(a.radius + 34);
      for (const b of nodes.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.radius + b.radius);
      }
    });
  });

  it("puts contributors closer to the centre than people who contributed nothing", () => {
    const graph = buildConstellationGraph({
      tastemakers: [person("idle"), person("some"), person("best")],
      events: [star("best", "a/one"), star("best", "a/two"), star("some", "a/one"), star("idle", "a/x")],
      decisions: { ...decide("a/one"), ...decide("a/two") },
      repos: {},
    });
    expect(graph.nodes.map((n) => n.login)).toEqual(["best", "some", "idle"]);
    expect(orbitOf(graph, "best")).toBeLessThan(orbitOf(graph, "some"));
    expect(orbitOf(graph, "some")).toBeLessThan(orbitOf(graph, "idle"));
    expect(orbitOf(graph, "idle")).toBeCloseTo(OUTER_ORBIT, 1);
    expect(graph.nodes.map((n) => n.luminary)).toEqual([true, true, false]);
  });

  it("lets weight break an otherwise equal contribution", () => {
    const graph = buildConstellationGraph({
      tastemakers: [person("light", 0.5), person("heavy", 2)],
      events: [star("light", "a/one"), star("heavy", "a/one")],
      ...empty,
    });
    expect(orbitOf(graph, "heavy")).toBeLessThan(orbitOf(graph, "light"));
  });

  it("links people by shared repositories, ignoring case and repeated events", () => {
    const graph = buildConstellationGraph({
      me: "Me",
      tastemakers: [person("ann"), person("bob"), person("cat")],
      events: [
        star("ann", "a/one"),
        star("ANN", "A/One"),
        star("bob", "a/one"),
        star("ann", "a/two"),
        star("bob", "a/two"),
        star("ann", "a/three"),
        star("cat", "a/three"),
        star("stranger", "a/one"),
        star("me", "a/two"),
      ],
      decisions: { ...decide("a/one"), ...decide("a/three", "skip") },
      repos: repoMap(makeRepo("a/one"), makeRepo("a/two"), makeRepo("a/three")),
    });
    const consensus = graph.edges
      .filter((e) => e.kind === "consensus")
      .map((e) => [[e.source, e.target].sort().join("+"), e.sharedRepos]);
    expect(Object.fromEntries(consensus)).toEqual({
      "ann+bob": ["a/one", "a/two"],
      "ann+cat": ["a/three"],
    });
    const affinity = graph.edges.filter((e) => e.source === ME_NODE_ID);
    expect(Object.fromEntries(affinity.map((e) => [e.target, e.sharedRepos]))).toEqual({
      ann: ["a/one", "a/two"],
      bob: ["a/one", "a/two"],
    });
    const ann = graph.nodes.find((n) => n.login === "ann")!;
    expect(ann).toMatchObject({ keptCount: 1, consensusCount: 3, totalStars: 3 });
    expect(ann.topRepos).toEqual(["a/one", "a/two", "a/three"]);
    expect(ann.avatarUrl).toBe("https://github.com/ann.png?size=64");
  });

  it("gives stronger links a wider, more opaque line", () => {
    const { edges } = buildConstellationGraph({
      tastemakers: [person("ann"), person("bob"), person("cat")],
      events: ["a/1", "a/2", "a/3"]
        .flatMap((r) => [star("ann", r), star("bob", r)])
        .concat(star("cat", "a/1")),
      ...empty,
    });
    const [strong, weak] = edges;
    expect(strong.sharedRepos).toHaveLength(3);
    expect(strong.width).toBeGreaterThan(weak.width);
    expect(strong.opacity).toBeGreaterThan(weak.opacity);
  });

  it("handles no people, one person, duplicates and the user following themselves", () => {
    expect(buildConstellationGraph({ tastemakers: [], events: [], ...empty })).toMatchObject({
      nodes: [],
      edges: [],
      totalPeople: 0,
    });
    const single = buildConstellationGraph({
      me: "me",
      tastemakers: [person("solo"), person("Solo"), person("ME")],
      events: [],
      ...empty,
    });
    expect(single.nodes).toHaveLength(1);
    expect(Number.isFinite(single.nodes[0].x) && Number.isFinite(single.nodes[0].y)).toBe(true);
    expect(single.nodes[0].topRepos).toEqual([]);
  });
});

describe("buildTasteTimeline", () => {
  const now = new Date("2026-06-15T00:00:00Z");

  it("sorts stars and keeps into UTC months, oldest first", () => {
    const timeline = buildTasteTimeline({
      me: "Me",
      now,
      decisions: {
        ...decide("a/kept", "keep", "2026-06-01T00:00:00Z"),
        ...decide("a/skipped", "skip", "2026-06-02T00:00:00Z"),
      },
      events: [
        star("me", "a/jan", "2026-01-31T23:59:59Z"),
        star("me", "a/feb", "2026-02-01T00:00:00Z"),
        star("me", "a/too-old", "2025-12-31T23:59:59Z"),
        star("me", "a/future", "2026-07-01T00:00:00Z"),
        star("me", "a/broken", "not a date"),
        star("someone", "a/other", "2026-03-01T00:00:00Z"),
      ],
      repos: {},
    });
    expect(timeline.months.map((m) => [m.month, m.total])).toEqual([
      ["2026-01", 1],
      ["2026-02", 1],
      ["2026-03", 0],
      ["2026-04", 0],
      ["2026-05", 0],
      ["2026-06", 1],
    ]);
  });

  it("spans a year boundary", () => {
    const { months } = buildTasteTimeline({ ...empty, events: [], now: new Date("2026-02-28T12:00:00Z") });
    expect(months.map((m) => m.month)).toEqual([
      "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02",
    ]);
  });

  it("counts a repository that was starred and later kept once, when it was starred", () => {
    const timeline = buildTasteTimeline({
      me: "me",
      now,
      decisions: decide("A/One"),
      events: [star("me", "a/one", "2026-04-02T00:00:00Z")],
      repos: repoMap(makeRepo("a/one", [], "Rust")),
    });
    expect(timeline.total).toBe(1);
    expect(timeline.months[3].languages).toEqual([
      { label: "Rust", seriesIndex: 0, count: 1, share: 1 },
    ]);
  });

  it("reports shares per month and the shift between leading topics", () => {
    const repos = repoMap(
      makeRepo("a/1", ["robotics"], "Python"),
      makeRepo("a/2", ["robotics", "zebra"], "Python"),
      makeRepo("a/3", ["databases"], "Rust"),
      makeRepo("a/4", ["databases"], "Rust"),
      makeRepo("a/5", [], ""),
      makeRepo("a/6", ["databases"], "Rust"),
    );
    const at = { "a/1": "03", "a/2": "03", "a/3": "03", "a/4": "06", "a/5": "06", "a/6": "06" };
    const timeline = buildTasteTimeline({
      me: "me",
      now,
      decisions: {},
      repos,
      events: Object.entries(at).map(([r, m]) => star("me", r, `2026-${m}-05T00:00:00Z`)),
    });
    const march = timeline.months[2];
    const lead = march.topics.find((s) => s.label === "robotics")!;
    expect(lead.count).toBe(2);
    expect(lead.share).toBeCloseTo(2 / 3);
    for (const month of timeline.months.filter((m) => m.total > 0)) {
      for (const segments of [month.topics, month.languages]) {
        expect(segments.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
        expect(segments.reduce((sum, s) => sum + s.count, 0)).toBe(month.total);
      }
    }
    expect(timeline.months[5].topics.at(-1)).toMatchObject({ label: null, seriesIndex: -1, count: 1 });
    expect(timeline.topicShift).toEqual({ from: "robotics", to: "databases" });
    expect(timeline.languageShift).toEqual({ from: "Python", to: "Rust" });
  });

  it("does not call a single repository a shift", () => {
    const timeline = buildTasteTimeline({
      me: "me",
      now,
      decisions: {},
      repos: repoMap(makeRepo("a/1", [], "Python"), makeRepo("a/2", [], "Rust")),
      events: [star("me", "a/1", "2026-03-05T00:00:00Z"), star("me", "a/2")],
    });
    expect(timeline.languageShift).toBeNull();
  });

  it("folds everything beyond five series into the rest", () => {
    const names = ["A", "B", "C", "D", "E", "F", "G"];
    const timeline = buildTasteTimeline({
      me: "me",
      now,
      decisions: {},
      repos: repoMap(...names.map((n) => makeRepo(`x/${n}`, [], n))),
      events: names.map((n) => star("me", `x/${n}`)),
    });
    expect(timeline.languageSeries).toEqual(["A", "B", "C", "D", "E"]);
    expect(timeline.months[5].languages.at(-1)).toMatchObject({ label: null, count: 2 });
  });

  it("stays well-formed without data", () => {
    const timeline = buildTasteTimeline({ ...empty, events: [], now });
    expect(timeline).toMatchObject({ isEmpty: true, total: 0, topicShift: null, languageShift: null });
    expect(timeline.months).toHaveLength(6);
  });
});

describe("components", () => {
  const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
  const props = {
    locale: "en" as SupportedLocale,
    me: "me",
    tastemakers: [person("ann"), person("bob"), person("cat")],
    events: [star("ann", "a/one"), star("bob", "a/one"), star("cat", "a/two")],
    ...empty,
  };
  const nodeOf = (root: HTMLElement, login: string) => root.querySelector(`[data-login="${login}"]`)!;

  it("highlights neighbours on hover and keeps the card reachable afterwards", () => {
    const { container, getByTestId } = render(createElement(ConstellationGraph, props));
    fireEvent.mouseEnter(nodeOf(container, "ann"));
    expect(nodeOf(container, "bob").getAttribute("opacity")).toBe("1");
    expect(nodeOf(container, "cat").getAttribute("opacity")).toBe("0.25");
    fireEvent.mouseLeave(nodeOf(container, "ann"));
    expect(nodeOf(container, "cat").getAttribute("opacity")).toBe("1");
    const link = getByTestId("constellation-card").querySelector('a[href="https://github.com/a/one"]');
    expect(link).not.toBeNull();
  });

  it("pins with the keyboard, holds while focus moves on, and releases on Escape", () => {
    const { container, getByTestId } = render(createElement(ConstellationGraph, props));
    fireEvent.focus(nodeOf(container, "ann"));
    fireEvent.keyDown(nodeOf(container, "ann"), { key: "Enter" });
    expect(nodeOf(container, "ann").getAttribute("aria-pressed")).toBe("true");
    fireEvent.blur(nodeOf(container, "ann"));
    fireEvent.focus(nodeOf(container, "cat"));
    expect(getByTestId("constellation-card").textContent).toContain("@ann");
    fireEvent.keyDown(nodeOf(container, "cat"), { key: "Escape" });
    expect(nodeOf(container, "ann").getAttribute("aria-pressed")).toBe("false");
    expect(getByTestId("constellation-card").textContent).not.toContain("@ann");
  });

  it("falls back to the initial when an avatar fails, and opens repositories in the app", () => {
    const onOpenRepo = vi.fn();
    const { container, getByText } = render(createElement(ConstellationGraph, { ...props, onOpenRepo }));
    fireEvent.error(nodeOf(container, "ann").querySelector("image")!);
    expect(nodeOf(container, "ann").querySelector("image")).toBeNull();
    expect(nodeOf(container, "ann").textContent).toContain("A");
    fireEvent.click(nodeOf(container, "ann"));
    fireEvent.click(getByText("a/one"));
    expect(onOpenRepo).toHaveBeenCalledWith("a/one");
  });

  it.each(LOCALES)("renders both empty states in %s", (locale) => {
    const graph = render(
      createElement(ConstellationGraph, { ...props, locale, tastemakers: [person("ann")] }),
    );
    expect(graph.getByTestId("constellation-empty").textContent).toBeTruthy();
    const timeline = render(createElement(TasteTimeline, { ...empty, locale, events: [] }));
    expect(timeline.getByTestId("taste-timeline-empty").textContent).toBeTruthy();
  });

  it("switches the timeline between topics and languages", () => {
    const { container, getByText } = render(
      createElement(TasteTimeline, {
        locale: "en",
        me: "me",
        decisions: {},
        repos: repoMap(makeRepo("a/one", ["robotics"], "Rust")),
        events: [star("me", "a/one", new Date().toISOString())],
      }),
    );
    expect(container.querySelectorAll("[data-month]")).toHaveLength(6);
    expect(container.textContent).toContain("robotics");
    fireEvent.click(getByText("Languages"));
    expect(container.textContent).toContain("Rust");
    expect(container.textContent).not.toContain("robotics");
  });
});
