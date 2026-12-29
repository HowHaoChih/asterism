// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { TasteConstellationMap } from "../src/components/TasteConstellationMap";
import { ASCENT, DESCENT, nameWidth, placeNames, wrapName } from "../src/views/people/chartNames";
import { ObservatorySignalsSection } from "../src/views/people/ObservatorySignalsSection";

afterEach(cleanup);

const view = { x: 0, y: 0, width: 600, height: 560 };
const size = 20;
const star = (id: string, x: number, y: number) => ({ id, name: id, x, y, radius: 12 });

describe("names on a star chart", () => {
  it("wraps a long name without losing a character", () => {
    expect(wrapName("@antfu", 20)).toEqual(["@antfu"]);
    const long = "command-line-interface-for-monorepo-maintainers";
    const lines = wrapName(long, 16);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe(long);
    for (const line of lines) expect(nameWidth(line)).toBeLessThanOrEqual(16);
  });

  it("keeps placed names apart and inside, the earlier one first", () => {
    const stars = Array.from({ length: 12 }, (_, i) => star(`person-${i}`, 60 + (i % 4) * 70, 60 + i * 14));
    const places = placeNames(stars, stars, { view, size });
    expect(places.has("person-0")).toBe(true);
    expect(places.size).toBeLessThan(stars.length);
    const boxes = [...places].map(([id, { x, y }]) => {
      const half = (nameWidth(id) * size) / 2;
      return { left: x - half, right: x + half, top: y - ASCENT * size, bottom: y + DESCENT * size };
    });
    boxes.forEach((a, i) => {
      expect(a.left).toBeGreaterThanOrEqual(-0.01);
      for (const b of boxes.slice(i + 1)) {
        expect(a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).toBe(false);
      }
    });
  });

  it("never drops the chosen person, however crowded it is", () => {
    const stars = Array.from({ length: 9 }, (_, i) => star(`p${i}`, 280 + (i % 3) * 20, 260 + Math.floor(i / 3) * 20));
    expect(placeNames(stars, stars, { view, size, always: "p4" }).has("p4")).toBe(true);
  });
});

it("draws the whole chosen name after every star of the taste map", () => {
  const label = "command-line-interface-for-monorepo-maintainers";
  const { container } = render(
    <TasteConstellationMap
      locale="en" languages={[]} tastemakers={[]} events={[]} repos={{}} totalProjects={9}
      topics={[{ label, count: 6, ratio: 0.6 }, { label: "rust", count: 4, ratio: 0.4 }]}
    />,
  );
  const svg = container.querySelector(".taste-map__svg")!;
  expect(svg.lastElementChild!.getAttribute("data-testid")).toBe("taste-map-chosen");
  expect(svg.lastElementChild!.textContent).toBe(label);
});

it("unfolds the deeper signals on arrival when they are a page of their own", () => {
  const props = {
    locale: "en" as const, me: "me", isDemo: false, tastemakers: [], events: [], decisions: {},
    repos: {}, excludeCuratedLists: true, onSelectCurator: () => undefined,
  };
  const { getByTestId, rerender } = render(<ObservatorySignalsSection {...props} />);
  const expanded = () => getByTestId("observatory-signals-toggle").getAttribute("aria-expanded");
  expect(expanded()).toBe("false");
  rerender(<ObservatorySignalsSection {...props} alone />);
  expect(expanded()).toBe("true");
});
