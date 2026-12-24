// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  computeTopicTrends,
  type TopicSignalEventInput,
  type TopicTrendReport,
  type TopicTrendRow,
  type TopicTrendWindowDays,
} from "@asterism/core";
import {
  TopicTrendMatrix,
  formatTrendDelta,
  matrixCopy,
  trendSparkPoints,
  type TopicTrendMatrixProps,
} from "../src/components/TopicTrendMatrix";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const row = (topic: string, overrides: Partial<TopicTrendRow> = {}): TopicTrendRow => ({
  topic,
  currentCount: 6,
  previousCount: 5,
  deltaPercent: 20,
  uniqueCurators: 3,
  uniqueRepos: 4,
  state: "steady",
  sparkline: [0, 1, 0, 2, 1, 0, 2],
  topRepos: ["acme/one", "acme/two"],
  ...overrides,
});

const ROWS = [
  row("agents", { state: "breakout", previousCount: 0, deltaPercent: 999 }),
  row("rust", { state: "rising", deltaPercent: 40 }),
  row("react"),
  row("webpack", { state: "cooling", deltaPercent: -60 }),
];

const makeReport = (
  rows: TopicTrendRow[] = ROWS,
  windowDays: TopicTrendWindowDays = 30,
): TopicTrendReport => ({
  windowDays,
  totalEventsInWindow: 24,
  breakoutTopics: rows.filter((item) => item.state === "breakout"),
  rows,
});

const renderMatrix = (props: Partial<TopicTrendMatrixProps> = {}) =>
  render(<TopicTrendMatrix report={makeReport()} {...props} />);

/** A host that answers a window change the way the app will. */
function Host({ onWindowChange }: { onWindowChange?: (days: TopicTrendWindowDays) => void }) {
  const [days, setDays] = useState<TopicTrendWindowDays>(7);
  return (
    <TopicTrendMatrix
      report={makeReport([row(`topic-of-${days}`)], days)}
      onWindowChange={(next) => {
        onWindowChange?.(next);
        setDays(next);
      }}
    />
  );
}

const windowButtons = () =>
  within(screen.getByRole("group", { name: /./ })).getAllByRole("button");
const windowButton = (name: string) => screen.getByRole("button", { name });
const rowButtons = () => screen.getAllByTestId("topic-trend-row");
const selectedWindows = () =>
  windowButtons()
    .filter((item) => item.getAttribute("aria-pressed") === "true")
    .map((item) => item.textContent);

describe("figures", () => {
  it("writes the change with a sign", () => {
    const format = (deltaPercent: number) =>
      formatTrendDelta({ deltaPercent, previousCount: 4 }, "New");
    expect([40, 0, -60, -100].map(format)).toEqual(["+40%", "0%", "−60%", "−100%"]);
  });

  it("marks the capped change as a lower bound", () => {
    expect(formatTrendDelta({ deltaPercent: 999, previousCount: 1 }, "New")).toBe("≥999%");
  });

  it("calls a topic without a baseline new and never prints NaN", () => {
    expect(formatTrendDelta({ deltaPercent: 999, previousCount: 0 }, "New")).toBe("New");
    expect(formatTrendDelta({ deltaPercent: Number.NaN, previousCount: 2 }, "New")).toBe("—");
  });

  it("maps seven buckets onto the drawing area", () => {
    const points = trendSparkPoints([0, 1, 2, 3, 4, 5, 6]);
    expect(points).toHaveLength(7);
    expect(points[0]).toEqual({ x: 3, y: 21 });
    expect(points[6]).toEqual({ x: 81, y: 3 });
  });

  it("draws a flat line for silence, short and broken data", () => {
    for (const values of [[0, 0, 0, 0, 0, 0, 0], [], [Number.NaN, -4]]) {
      const points = trendSparkPoints(values);
      expect(points).toHaveLength(7);
      expect(points.every((point) => point.y === 21)).toBe(true);
    }
  });
});

describe("empty states", () => {
  it("explains an empty period and keeps the periods reachable", () => {
    renderMatrix({ report: makeReport([]) });
    expect(screen.getByTestId("topic-trend-empty").textContent).toBe(matrixCopy("en").empty);
    expect(screen.queryAllByTestId("topic-trend-row")).toHaveLength(0);
    expect(windowButtons()).toHaveLength(3);
  });

  it("says so when nothing breaks out", () => {
    renderMatrix({ report: makeReport([row("react")]) });
    expect(screen.getByTestId("topic-trend-no-breakouts")).toBeTruthy();
    expect(screen.queryByTestId("topic-trend-breakout")).toBeNull();
  });
});

describe("window switch", () => {
  it("offers 7d, 30d and 90d and selects the window of the report", () => {
    renderMatrix();
    expect(windowButtons().map((t) => t.textContent)).toEqual(["7d", "30d", "90d"]);
    expect(selectedWindows()).toEqual(["30d"]);
  });

  it.each([
    ["30d", 30],
    ["90d", 90],
  ] as const)("asks for the %s report on click", (name, days) => {
    const onWindowChange = vi.fn();
    render(<Host onWindowChange={onWindowChange} />);
    fireEvent.click(windowButton(name));
    expect(onWindowChange.mock.calls).toEqual([[days]]);
    expect(selectedWindows()).toEqual([name]);
    expect(rowButtons()[0].dataset.topic).toBe(`topic-of-${days}`);
  });

  it("does not ask again for the current window", () => {
    const onWindowChange = vi.fn();
    renderMatrix({ onWindowChange });
    fireEvent.click(windowButton("30d"));
    expect(onWindowChange).not.toHaveBeenCalled();
  });

  it("adds no page tabs and keeps every period reachable with Tab", () => {
    renderMatrix();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(windowButtons().map((button) => button.tabIndex)).toEqual([0, 0, 0]);
  });
});

describe("topics", () => {
  it("reports the clicked row", () => {
    const onSelectTopic = vi.fn();
    renderMatrix({ onSelectTopic });
    fireEvent.click(rowButtons()[1]);
    expect(onSelectTopic.mock.calls).toEqual([["rust"]]);
  });

  it("reports the clicked breakout", () => {
    const onSelectTopic = vi.fn();
    renderMatrix({ onSelectTopic });
    fireEvent.click(screen.getByTestId("topic-trend-breakout"));
    expect(onSelectTopic.mock.calls).toEqual([["agents"]]);
  });

  it("can be clicked without a callback", () => {
    renderMatrix();
    expect(() => fireEvent.click(rowButtons()[0])).not.toThrow();
  });

  it("marks the selected topic only when the host tracks one", () => {
    const pressed = () => rowButtons().map((button) => button.getAttribute("aria-pressed"));
    const { rerender } = renderMatrix();
    expect(pressed()).toEqual([null, null, null, null]);
    rerender(<TopicTrendMatrix report={makeReport()} selectedTopic="react" />);
    expect(pressed()).toEqual(["false", "false", "true", "false"]);
  });

  it("states the momentum with a symbol and a word", () => {
    renderMatrix();
    const badges = screen.getAllByTestId("topic-trend-badge").map((badge) => badge.textContent);
    expect(badges).toEqual(["▲Breakout New", "▲Rising +40%", "•Steady +20%", "▼Cooling −60%"]);
  });

  it("draws one seven-point curve per row", () => {
    renderMatrix();
    const curves = screen.getAllByTestId("topic-trend-sparkline");
    expect(curves).toHaveLength(ROWS.length);
    for (const curve of curves) {
      expect(curve.querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(7);
    }
  });

  it("shows counts and at most three repos", () => {
    const topRepos = ["a/1", "a/2", "a/3", "a/4"];
    renderMatrix({
      report: makeReport([row("solo", { currentCount: 1, uniqueCurators: 1, uniqueRepos: 1, topRepos })]),
    });
    expect(screen.getByTestId("topic-trend-figures").textContent).toBe(
      "1 star (5 before) · 1 curator · 1 repo",
    );
    expect(screen.getByTestId("topic-trend-repos").textContent).toBe("a/1, a/2, a/3");
  });

  it("folds a long list and opens it", () => {
    renderMatrix({ report: makeReport(Array.from({ length: 15 }, (_, i) => row(`t${i}`))) });
    expect(rowButtons()).toHaveLength(12);
    const toggle = screen.getByTestId("topic-trend-toggle");
    expect(toggle.textContent).toBe("Show all (3 more)");
    fireEvent.click(toggle);
    expect(rowButtons()).toHaveLength(15);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(rowButtons()).toHaveLength(12);
  });

  it("limits the breakout badges to six", () => {
    const rows = Array.from({ length: 9 }, (_, i) => row(`t${i}`, { state: "breakout" }));
    renderMatrix({ report: makeReport(rows) });
    expect(screen.getAllByTestId("topic-trend-breakout")).toHaveLength(6);
  });

  it("renders a report of the core engine as it is", () => {
    const events: TopicSignalEventInput[] = ["alice", "bob"].map((curatorLogin) => ({
      repoFullName: "acme/agent",
      curatorLogin,
      timestamp: "2026-12-23T00:00:00Z",
      topics: ["AI Agents"],
    }));
    const report = computeTopicTrends(events, { windowDays: 7, referenceDate: "2026-12-24" });
    renderMatrix({ report });
    expect(screen.getByTestId("topic-trend-breakout").textContent).toContain("ai-agents");
    expect(selectedWindows()).toEqual(["7d"]);
  });
});

describe("locales", () => {
  it.each(LOCALES)("renders %s", (locale) => {
    const copy = matrixCopy(locale);
    renderMatrix({ locale });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(copy.title);
    expect(screen.getByRole("group").getAttribute("aria-label")).toBe(copy.windows);
    const badges = screen.getAllByTestId("topic-trend-badge");
    for (const [i, state] of (["breakout", "rising", "steady", "cooling"] as const).entries()) {
      expect(badges[i].textContent).toContain(copy.state[state]);
    }
  });

  it("has its own title in every language", () => {
    expect(new Set(LOCALES.map((locale) => matrixCopy(locale).title)).size).toBe(LOCALES.length);
  });

  it("falls back to English for anything unknown", () => {
    for (const locale of [undefined, "", "fr", "constructor"]) {
      expect(matrixCopy(locale)).toBe(matrixCopy("en"));
    }
  });
});

describe("safety and accessibility", () => {
  const HOSTILE = '<img src=x onerror="alert(1)">';

  it("shows markup in topics and repos as text", () => {
    const onSelectTopic = vi.fn();
    const { container } = renderMatrix({
      report: makeReport([row(HOSTILE, { state: "breakout", topRepos: ["<script>x</script>"] })]),
      onSelectTopic,
    });
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
    fireEvent.click(rowButtons()[0]);
    expect(onSelectTopic).toHaveBeenCalledWith(HOSTILE);
  });

  it("never sets raw HTML", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(resolve(here, "../src/components/TopicTrendMatrix.tsx"), "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });

  it("gives every button a type and a name that contains its visible text", () => {
    renderMatrix({ maxVisibleRows: 2 });
    const buttons = [...screen.getByTestId("topic-trend-matrix").querySelectorAll("button")];
    expect(buttons).toHaveLength(3 + 1 + 2 + 1);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
      // The content is the name, so the two cannot drift apart.
      expect(button.hasAttribute("aria-label")).toBe(false);
      expect(button.textContent?.trim()).not.toBe("");
    }
    expect(screen.getByRole("button", { name: /^rust 6 stars .* Rising \+40%$/ })).toBeTruthy();
  });

  it("draws a focus outline on topic buttons", () => {
    renderMatrix();
    for (const button of [...rowButtons(), screen.getByTestId("topic-trend-breakout")]) {
      expect(button.className).toContain("focus-visible:outline-2");
    }
  });
});
