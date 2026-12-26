// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ResonanceTimeline,
  ResonanceTrack,
  spreadPositions,
  trackDays,
  trackPosition,
} from "../src/views/explore/ResonanceTrack";
import { rateShare } from "../src/views/explore/signalScope";

const NOW = Date.parse("2026-12-01T00:00:00Z");
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("resonance track", () => {
  it("covers 90 days, or 180 when every star counts", () => {
    expect([7, 30, 90, null].map(trackDays)).toEqual([90, 90, 90, 180]);
  });

  it("maps dates to the axis, holds outliers at the ends and drops unreadable dates", () => {
    expect(trackPosition(daysAgo(0), 90, NOW)).toBe(1);
    expect(trackPosition(daysAgo(45), 90, NOW)).toBe(0.5);
    expect(trackPosition(daysAgo(45), 180, NOW)).toBe(0.75);
    expect(trackPosition(daysAgo(400), 90, NOW)).toBe(0);
    expect(trackPosition(daysAgo(-3), 90, NOW)).toBe(1);
    expect(trackPosition("", 90, NOW)).toBeNull();
  });

  it("draws one dot per person, with only the newest in amber, and says it in words", () => {
    render(
      <ResonanceTrack
        locale="en"
        days={90}
        stars={[
          { login: "new", starredAt: daysAgo(3) },
          { login: "old", starredAt: daysAgo(12) },
          { login: "bad", starredAt: "nope" },
        ]}
      />,
    );
    const track = screen.getByRole("img", { name: /^2 people starred within 9 d, latest: 3/ });
    const dots = [...track.querySelectorAll("circle")];
    expect(dots.map((dot) => dot.getAttribute("r"))).toEqual(["2", "2.5"]);
    expect(dots.map((dot) => dot.getAttribute("fill"))).toEqual([
      "var(--ink-secondary)",
      "var(--starlight)",
    ]);
    const positions = dots.map((dot) => dot.getAttribute("cx")!);
    expect(positions.every((position) => position.endsWith("%"))).toBe(true);
    expect(parseFloat(positions[1])).toBeGreaterThan(parseFloat(positions[0]));
  });

  it("joins adjacent dates with fixed-weight arcs aligned to the dots", () => {
    render(
      <ResonanceTrack
        locale="en"
        days={90}
        stars={[0, 45, 90].map((age) => ({ login: `curator-${age}`, starredAt: daysAgo(age) }))}
      />,
    );
    const track = screen.getByRole("img");
    const plot = track.querySelector("svg")!;
    const line = plot.querySelector("path")!;
    expect(plot.getAttribute("viewBox")).toBe("0 0 100 16");
    expect(plot.getAttribute("preserveAspectRatio")).toBe("none");
    expect(line.getAttribute("stroke")).toBe("var(--border-strong)");
    expect(line.getAttribute("stroke-width")).toBe("1");
    expect(line.getAttribute("vector-effect")).toBe("non-scaling-stroke");

    const positions = [...track.querySelectorAll("circle")].map((dot) => parseFloat(dot.getAttribute("cx")!));
    const curves = [...line.getAttribute("d")!.matchAll(/M([\d.]+) 8\.5Q[\d.]+ ([\d.]+) ([\d.]+) 8\.5/g)];
    expect(curves.map(([, start, , end]) => [Number(start), Number(end)])).toEqual([
      [positions[0], positions[1]],
      [positions[1], positions[2]],
    ]);
    for (const [, , controlY] of curves) {
      expect(Number(controlY)).toBeGreaterThanOrEqual(0.5);
      expect(Number(controlY)).toBeLessThan(8.5);
    }
  });

  it("renders nothing without a readable date", () => {
    const { container } = render(
      <ResonanceTrack locale="en" days={90} stars={[{ login: "bad", starredAt: "" }]} />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("widens the drawer track to 180 days when a star is older than 90", () => {
    const at = (days: number) => [{ login: "ada", starredAt: daysAgo(days) }];
    const track = (days: number) => (
      <ResonanceTimeline locale="en" stars={at(days)} avatarUrlFor={() => undefined} />
    );
    const { rerender } = render(track(10));
    const axis = () => screen.getByTestId("resonance-timeline").lastElementChild!.textContent;
    expect(axis()).toBe("90 days agoToday");
    rerender(track(120));
    expect(axis()).toBe("180 days agoToday");
    rerender(track(400));
    expect(axis()).toBe("180+ days agoToday");
  });

  it("spreads crowded pictures without leaving the track or changing their order", () => {
    const close = (list: number[]) => list.map((n) => Number(n.toFixed(3)));
    expect(close(spreadPositions([0.2, 0.8], 0.1))).toEqual([0.2, 0.8]);
    expect(close(spreadPositions([0.99, 1, 1], 0.1))).toEqual([0.8, 0.9, 1]);
    expect(close(spreadPositions([0, 0, 0.05], 0.1))).toEqual([0, 0.1, 0.2]);
    const many = spreadPositions(Array.from({ length: 40 }, () => 0.5), 0.1);
    expect(many[0]).toBeGreaterThanOrEqual(0);
    expect(many[39]).toBeLessThanOrEqual(1.000001);
  });
});

describe("trending rate bar", () => {
  it("uses a log scale and never leaves 0..1", () => {
    expect(rateShare(500, 500)).toBe(1);
    expect(rateShare(50, 500)).toBeGreaterThan(0.5);
    expect(rateShare(0.4, 500)).toBeGreaterThan(0);
    expect([rateShare(0, 500), rateShare(5, 0), rateShare(Number.NaN, 5)]).toEqual([0, 0, 0]);
  });
});
