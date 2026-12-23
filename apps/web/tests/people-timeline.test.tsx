// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { Repo, StarEvent } from "@asterism/core";
import type { TasteMonth, TasteSegment } from "../src/views/people/constellationLayout";
import { TasteTimeline } from "../src/views/people/TasteTimeline";
import { findRise, toBands, toRows } from "../src/views/people/timelineBands";

afterEach(cleanup);

const month = (key: string, counts: Record<string, number>): TasteMonth => {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const topics = Object.entries(counts).map(
    ([label, count], seriesIndex): TasteSegment => ({ label, seriesIndex, count, share: count / total }),
  );
  return { month: key, total, topics, languages: [] };
};

describe("taste timeline rules", () => {
  it("keeps four series and folds the others into the rest without losing any", () => {
    const { topics } = month("2026-06", { a: 5, b: 4, c: 3, d: 2, e: 1 });
    const bands = toBands([...topics, { label: null, seriesIndex: -1, count: 5, share: 0 }]);
    expect(bands.map((b) => b.label)).toEqual(["a", "b", "c", "d", null]);
    expect(bands.reduce((sum, b) => sum + b.count, 0)).toBe(20);
  });

  it("marks only the band that grew the most in the latest month with growth", () => {
    const months = [
      month("2026-04", { a: 1 }),
      month("2026-05", { a: 5, b: 1 }),
      month("2026-06", { a: 6, b: 4 }),
      month("2026-07", {}),
    ];
    expect(findRise(months, "topics")).toEqual({ month: "2026-06", label: "b", gain: 3 });
  });

  it("marks nothing when nothing grew or there is no month to compare with", () => {
    expect(findRise([month("2026-05", { a: 3 }), month("2026-06", { a: 2 })], "topics")).toBeNull();
    expect(findRise([month("2026-06", { a: 2 })], "topics")).toBeNull();
    expect(findRise([], "topics")).toBeNull();
  });

  it("joins neighbouring quiet months into one row", () => {
    const rows = toRows([
      month("2026-01", {}),
      month("2026-02", {}),
      month("2026-03", { a: 1 }),
      month("2026-04", {}),
    ]);
    expect(rows.map((r) => (r.kind === "quiet" ? r.months.length : r.month.month))).toEqual([2, "2026-03", 1]);
  });
});

describe("TasteTimeline", () => {
  it("draws one amber band and one row for the quiet months", () => {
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
    const star = (name: string): StarEvent => ({
      login: "me",
      repo: name,
      starredAt: new Date().toISOString(),
      starsWhenSeen: null,
    });
    const { container, getAllByTestId } = render(
      <TasteTimeline
        locale="en"
        me="me"
        decisions={{}}
        repos={{ "a/1": repo("a/1", "robotics"), "a/2": repo("a/2", "robotics"), "a/3": repo("a/3", "cad") }}
        events={["a/1", "a/2", "a/3"].map(star)}
      />,
    );
    expect(container.querySelectorAll("[data-rising]")).toHaveLength(1);
    expect(container.textContent).toContain("+2 on last month");
    expect(getAllByTestId("taste-timeline-quiet")).toHaveLength(1);
  });

  it("carries no hard-coded hue", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const read = (file: string) => readFileSync(resolve(here, "../src/views/people", file), "utf8");
    const css = read("people.css");
    for (const source of [read("TasteTimeline.tsx"), css]) {
      expect(source).not.toMatch(/#[0-9a-f]{6}\b/i);
      expect(source).not.toContain("languageColor");
    }
    expect(read("TasteTimeline.tsx")).toContain("--segment-active-bg");
  });
});
