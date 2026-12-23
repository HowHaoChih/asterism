// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Decision, Repo, StarEvent } from "@asterism/core";
import {
  axisTicks,
  buildTastePeriods,
  TasteTimelineChart,
  trendPath,
  type TastePeriod,
} from "../src/views/people/TasteTimelineChart";

afterEach(cleanup);

const period = (month: string, counts: Record<string, number>, kept = 0): TastePeriod => {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return {
    month,
    total,
    kept,
    topics: Object.entries(counts).map(([label, count], seriesIndex) => ({
      label,
      seriesIndex,
      count,
      share: count / total,
    })),
    languages: [],
  };
};

const PERIODS = [
  period("2026-01", { agents: 2, cli: 1 }, 1),
  period("2026-02", {}),
  period("2026-03", { agents: 3, cli: 5, db: 2, ui: 1 }, 4),
  period("2026-04", { cli: 1 }, 1),
];

const slider = () => screen.getByTestId("taste-chart-slider");
const readout = () => screen.getByTestId("taste-chart-readout").textContent ?? "";
const press = (key: string, init = {}) => fireEvent.keyDown(slider(), { key, ...init });
/** Every attribute of the drawing that carries a number. */
const geometry = (root: Element) =>
  [...root.querySelectorAll("svg *")]
    .flatMap((el) => [...el.attributes].map((a) => `${a.name}=${a.value}`))
    .join("\n");

const repo = (fullName: string, topic: string): Repo => ({
  fullName,
  description: "",
  language: "Rust",
  stars: 1,
  topics: [topic],
  createdAt: "",
  pushedAt: "",
  archived: false,
  htmlUrl: "",
});
const star = (name: string, starredAt: string): StarEvent => ({
  login: "Me",
  repo: name,
  starredAt,
  starsWhenSeen: null,
});
const keep = (name: string, decidedAt: string) =>
  ({ repo: name, decision: "keep", decidedAt }) as Decision;

describe("taste chart geometry", () => {
  it("draws no curve through fewer than two points", () => {
    expect(trendPath([])).toBe("");
    expect(trendPath([{ x: 3, y: 4 }])).toBe("");
  });

  it("passes through every point with finite coordinates", () => {
    const d = trendPath([{ x: 0, y: 10 }, { x: 30, y: 10 }, { x: 60, y: 0 }]);
    expect(d).toMatch(/^M0 10(C(-?[\d.]+ ){5}-?[\d.]+){2}$/);
    expect(d).toContain("30 10C");
    expect(d.endsWith("60 0")).toBe(true);
  });

  it("never overshoots the range of the data", () => {
    const ys = [100, 100, 0, 90, 100, 20];
    const d = trendPath(ys.map((y, i) => ({ x: i * 10, y })));
    const numbers = d.match(/-?[\d.]+/g)!.map(Number);
    for (const y of numbers.filter((_, i) => i % 2 === 1)) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(100);
    }
  });

  it.each([0, 1, 3, 4, 7, 29, 40, 101, 4999])("has whole, evenly spaced ticks up to %i", (max) => {
    const ticks = axisTicks(max);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(Math.max(1, max));
    expect(ticks.length).toBeLessThanOrEqual(4);
    expect(ticks.every((t, i) => Number.isInteger(t) && t === i * ticks[1])).toBe(true);
  });

  it("falls back to a drawable axis for invalid numbers", () => {
    expect(axisTicks(Number.NaN)).toEqual([0, 1]);
    expect(axisTicks(Number.POSITIVE_INFINITY)).toEqual([0, 1]);
  });
});

describe("buildTastePeriods", () => {
  const now = new Date("2026-06-15T00:00:00Z");
  const repos = { "a/1": repo("a/1", "cad"), "a/2": repo("a/2", "cad"), "a/3": repo("a/3", "cad") };
  const build = (decisions: Decision[], events: StarEvent[], me?: string) =>
    buildTastePeriods({
      me,
      repos,
      events,
      now,
      decisions: Object.fromEntries(decisions.map((d) => [d.repo, d])),
    });

  it("divides each month into kept and starred without counting a repository twice", () => {
    const periods = build(
      [keep("a/1", "2026-06-02T00:00:00Z"), keep("a/2", "2026-06-03T00:00:00Z")],
      [star("A/2", "2026-05-01T00:00:00Z"), star("a/3", "2026-06-01T00:00:00Z")],
      "me",
    );
    expect(periods.map((p) => [p.month, p.total, p.kept]).slice(-2)).toEqual([
      ["2026-05", 1, 0],
      ["2026-06", 2, 1],
    ]);
  });

  it("counts only kept repositories without a login", () => {
    const periods = build(
      [keep("a/1", "2026-06-02T00:00:00Z")],
      [star("a/3", "2026-06-01T00:00:00Z")],
    );
    expect(periods.at(-1)).toMatchObject({ total: 1, kept: 1 });
  });
});

describe("TasteTimelineChart", () => {
  it("draws the area, the curve, and one point per month without NaN or Infinity", () => {
    const { container } = render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    expect(screen.getByTestId("taste-chart-curve").getAttribute("d")).toMatch(/^M[\d.]+ /);
    expect(screen.getByTestId("taste-chart-area").getAttribute("d")).toMatch(/Z$/);
    expect(screen.getAllByTestId("taste-chart-point")).toHaveLength(4);
    expect(geometry(container)).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("stays drawable when the data carries invalid counts", () => {
    const broken = { ...PERIODS[0], month: "broken", total: Number.NaN, kept: Number.NaN };
    const { container } = render(
      <TasteTimelineChart locale="en" periods={[broken, PERIODS[2]]} />,
    );
    expect(geometry(container)).not.toMatch(/NaN|Infinity/);
  });

  it("opens on the latest month", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    expect(readout()).toContain("Apr 2026");
    expect(readout()).toContain("1 repo");
    expect(slider().getAttribute("aria-valuenow")).toBe("4");
  });

  it("steps with the arrow keys and stops at both ends", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    press("ArrowRight");
    expect(readout()).toContain("Apr 2026");
    press("ArrowLeft");
    expect(readout()).toContain("Mar 2026");
    press("ArrowRight");
    expect(readout()).toContain("Apr 2026");
    for (let i = 0; i < 9; i++) press("ArrowLeft");
    expect(readout()).toContain("Jan 2026");
  });

  it("jumps with Home and End", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    press("Home");
    expect(readout()).toContain("Jan 2026");
    press("End");
    expect(readout()).toContain("Apr 2026");
  });

  it("keeps its keys from the app and leaves all others alone", () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <TasteTimelineChart locale="en" periods={PERIODS} />
      </div>,
    );
    expect(press("ArrowLeft")).toBe(false);
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(press("j")).toBe(true);
    expect(press("ArrowLeft", { altKey: true })).toBe(true);
    expect(onKeyDown).toHaveBeenCalledTimes(2);
    expect(readout()).toContain("Mar 2026");
  });

  it("reads out the month under the pointer and keeps it when the pointer leaves", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    // Unmeasured, the drawing is 640 wide: four slots of 150 after the axis.
    fireEvent.pointerMove(slider(), { clientX: 40 });
    expect(readout()).toContain("Jan 2026");
    fireEvent.pointerMove(slider(), { clientX: 400 });
    expect(readout()).toContain("Mar 2026");
    fireEvent.pointerLeave(slider());
    expect(readout()).toContain("Mar 2026");
    fireEvent.pointerMove(slider(), { clientX: 9999 });
    expect(readout()).toContain("Apr 2026");
  });

  it("picks a month by touch", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    fireEvent.pointerDown(slider(), { clientX: 0 });
    expect(readout()).toContain("Jan 2026");
  });

  it("states both counts and the three most active topics in order", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    press("ArrowLeft");
    expect(readout()).toMatch(/11 repos.*Starred 7.*Kept 4.*Top topics.*cli5.*agents3.*db2$/);
  });

  it("says so when a month is quiet, and keeps the height of the readout", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    const before = screen.getByTestId("taste-chart-readout").className;
    press("Home");
    press("ArrowRight");
    expect(readout()).toContain("Nothing new");
    expect(slider().getAttribute("aria-valuetext")).toBe("Feb 2026, Nothing new");
    expect(screen.getByTestId("taste-chart-readout").className).toBe(before);
    expect(before).toContain("h-11");
  });

  it("moves the cursor and the lit point together", () => {
    const { container } = render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    press("Home");
    const lit = container.querySelectorAll("[data-active]");
    expect(lit).toHaveLength(1);
    expect(screen.getByTestId("taste-chart-cursor").style.transform).toBe(
      `translateX(${lit[0].getAttribute("cx")}px)`,
    );
  });

  it("is a labelled slider that speaks the readout", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    const control = screen.getByRole("slider", { name: "Repos kept and starred per month" });
    expect(control.tabIndex).toBe(0);
    expect(control.getAttribute("aria-valuemin")).toBe("1");
    expect(control.getAttribute("aria-valuemax")).toBe("4");
    expect(control.textContent).toBe("");
    press("ArrowLeft");
    expect(control.getAttribute("aria-valuetext")).toBe(
      "Mar 2026, 11 repos, Starred 7, Kept 4, Top topics: cli 5 (+5 on last month), agents 3, db 2",
    );
  });

  it("summarises the drawing in its image label", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Repos kept and starred per month, Jan 2026 – Apr 2026, 15 repos",
    );
  });

  it("marks only the month with the latest rise in amber", () => {
    render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    const amber = screen
      .getAllByTestId("taste-chart-point")
      .map((point) => point.getAttribute("fill") === "var(--starlight)");
    expect(amber).toEqual([false, false, true, false]);
  });

  it.each([
    ["no months", []],
    ["only quiet months", [period("2026-01", {}), period("2026-02", {})]],
  ])("shows a calm empty state for %s", (_, periods) => {
    const { container } = render(<TasteTimelineChart locale="en" periods={periods} />);
    expect(screen.getByTestId("taste-chart-empty").textContent).toBe("No months to chart yet");
    expect(screen.queryByRole("slider")).toBeNull();
    expect(geometry(container)).not.toMatch(/NaN|Infinity/);
  });

  it("shows a single month as one point without a curve", () => {
    const { container } = render(<TasteTimelineChart locale="en" periods={[PERIODS[0]]} />);
    expect(screen.getAllByTestId("taste-chart-point")).toHaveLength(1);
    expect(screen.queryByTestId("taste-chart-curve")).toBeNull();
    expect(screen.queryByTestId("taste-chart-area")).toBeNull();
    expect(geometry(container)).not.toMatch(/NaN|Infinity/);
    for (const key of ["ArrowLeft", "ArrowRight", "Home", "End"]) press(key);
    expect(readout()).toContain("Jan 2026");
  });

  it("falls back to the latest month when the picked one leaves the data", () => {
    const { rerender } = render(<TasteTimelineChart locale="en" periods={PERIODS} />);
    press("Home");
    rerender(<TasteTimelineChart locale="en" periods={PERIODS.slice(1)} />);
    expect(readout()).toContain("Apr 2026");
  });

  it.each(["zh-TW", "zh-CN", "ja", "ko"] as const)("speaks %s", (locale) => {
    render(<TasteTimelineChart locale={locale} periods={PERIODS} />);
    expect(slider().getAttribute("aria-label")).not.toMatch(/[a-z]{3}/i);
    expect(readout()).not.toMatch(/Starred|Kept|Top topics|repos/);
  });

  it("carries no hard-coded hue and moves only when motion is welcome", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/views/people/TasteTimelineChart.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
    expect(source.match(/(?<!motion-safe:)\b(transition|duration|animate)-/g)).toBeNull();
  });
});
