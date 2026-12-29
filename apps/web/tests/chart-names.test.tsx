// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { TasteConstellationMap } from "../src/components/TasteConstellationMap";
import { ASCENT, chartScale, DESCENT, nameWidth, placeNames, placePlate, wrapName } from "../src/views/people/chartNames";
import { buildTasteConstellation } from "../src/views/people/tasteConstellationLayout";
import { ZOOM_LEVELS, zoomViewBox } from "../src/views/people/tasteMapTouch";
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
    const boxes = [...places].map(([id, place]) => {
      const x = place.x + place.dx * size;
      const y = place.y + place.dy * size;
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

describe("the plate of the chosen star", () => {
  const LONG = "wandering-maintainer-of-many-widgets-42";
  const curators = (names: string[]) =>
    buildTasteConstellation({
      languages: [], topics: [], events: [], repos: {},
      tastemakers: names.map((login, i) => ({ login, note: "", weight: i === 0 ? 2 : i === 1 ? 1.9 : 1 })),
    }).nodes;
  const dense = [
    ["the reviewed case", curators([LONG, "sample-510", ...Array.from({ length: 26 }, (_, i) => `filler-${i}`)])],
    ["long names only", curators(Array.from({ length: 28 }, (_, i) => `${LONG.slice(0, 36)}-${i}`))],
  ] as const;

  it.each(dense)("hides no star at any zoom, for any choice: %s", (_, nodes) => {
    const faults: string[] = [];
    for (const [width, height] of [[348, 203], [370, 216]]) {
      for (const fontScale of [0.925, 1, 1.25]) {
        for (const zoom of ZOOM_LEVELS) {
          for (const node of nodes) {
            const box = zoomViewBox(zoom, zoom > 1 ? node : undefined);
            const size = (13 * fontScale) / chartScale({ width: width!, height: height!, fontScale }, box);
            const plate = placePlate({ ...node, name: node.label }, nodes.filter((n) => n !== node), { view: box, size, lift: true });
            const where = `${width} x${fontScale} zoom ${zoom} ${node.label}`;
            expect(plate.lines.join("")).toBe(node.label);
            if (plate.x < box.x || plate.x + plate.width > box.x + box.width || plate.y < box.y || plate.y + plate.height > box.y + box.height) faults.push(`${where}: cut off`);
            for (const { x, y, radius, label } of nodes) {
              const dx = Math.max(plate.x - x, 0, x - plate.x - plate.width);
              const dy = Math.max(plate.y - y, 0, y - plate.y - plate.height);
              if (Math.hypot(dx, dy) < radius) faults.push(`${where}: covers ${label}`);
              if (!plate.leader || label === node.label) continue;
              const { from, to } = plate.leader;
              for (let i = 0; i <= 40; i++) {
                const [lx, ly] = [from.x + ((to.x - from.x) * i) / 40, from.y + ((to.y - from.y) * i) / 40];
                if (Math.hypot(lx - x, ly - y) < radius) {
                  faults.push(`${where}: line across ${label}`);
                  break;
                }
              }
            }
          }
        }
      }
    }
    expect(faults).toEqual([]);
  });

  it("stays right above a star with room around it", () => {
    const plate = placePlate(star("antfu", 300, 300), [], { view, size, lift: true });
    expect(plate.y + plate.height).toBeCloseTo(300 - 12 - 6);
    expect(plate.x + plate.width / 2).toBeCloseTo(300);
    expect(plate.leader).toBeNull();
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
