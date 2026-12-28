// @vitest-environment happy-dom
/** The People view in a hand: folded roster, one taste group at a time, a star chart you can tap. */
import { readFileSync } from "node:fs";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { TasteConstellationMap } from "../src/components/TasteConstellationMap";
import { buildTasteConstellation } from "../src/views/people/tasteConstellationLayout";
import { HIT_RADIUS, starsNear, zoomViewBox } from "../src/views/people/tasteMapTouch";
import { PeopleSectionNav, TASTE_GROUPS, type TasteGroupId } from "../src/views/people/PeopleSectionNav";

function touchDevice(phone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("hover: none"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => touchDevice(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const topics = [
  { label: "cli", count: 6, ratio: 0.6 },
  { label: "rust", count: 4, ratio: 0.4 },
];

function renderMap(onSelectTopic = vi.fn()) {
  render(
    <TasteConstellationMap
      locale="en"
      languages={[]}
      topics={topics}
      tastemakers={[]}
      events={[]}
      repos={{}}
      totalProjects={10}
      onSelectTopic={onSelectTopic}
    />,
  );
  return onSelectTopic;
}

const star = (topic: string) => screen.getByRole("button", { name: new RegExp(`^Topics ${topic},`) });

describe("star chart by touch", () => {
  it("previews on a tap and leaves the page only through the detail button", () => {
    const select = renderMap();
    fireEvent.pointerDown(star("rust"), { pointerType: "touch" });
    fireEvent.click(star("rust"), { detail: 1 });
    expect(select).not.toHaveBeenCalled();
    expect(star("rust").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /View topic in Explore/ }));
    expect(select).toHaveBeenCalledWith("rust");
  });

  it("keeps the direct jump for a mouse and for the keyboard", () => {
    touchDevice(false);
    const select = renderMap();
    fireEvent.pointerDown(star("rust"), { pointerType: "mouse" });
    fireEvent.click(star("rust"), { detail: 1 });
    fireEvent.keyDown(star("cli"), { key: "Enter" });
    expect(select.mock.calls).toEqual([["rust"], ["cli"]]);
  });

  it("offers every star in a list and zooms back to the whole map", () => {
    const select = renderMap();
    const zoomed = () => document.querySelector(".taste-map__svg")!.getAttribute("viewBox");
    fireEvent.click(screen.getByTestId("taste-map-zoom-in"));
    expect(zoomed()).not.toBe("0 0 720 420");
    fireEvent.click(screen.getByTestId("taste-map-reset"));
    expect(zoomed()).toBe("0 0 720 420");
    fireEvent.click(screen.getByTestId("taste-map-list-toggle"));
    fireEvent.click(within(screen.getByTestId("taste-map-list")).getByRole("button", { name: /^rust/ }));
    expect(select).not.toHaveBeenCalled();
    expect(document.querySelector(".taste-map__detail-main strong")!.textContent).toBe("rust");
  });

  it("finds all stars inside a 44px circle, nearest first, at any screen scale", () => {
    const [a, b] = buildTasteConstellation({ languages: [], topics, tastemakers: [], events: [], repos: {} }).nodes;
    const near = [{ ...a!, x: 100, y: 100, radius: 5 }, { ...b!, x: 130, y: 100, radius: 5 }];
    // Half size: the stars are 15px apart on screen.
    const rect = { left: 0, top: 0, width: 360, height: 210 };
    expect(starsNear(near, { x: 64, y: 50 }, rect, zoomViewBox(1)).map((n) => n.id)).toEqual([b!.id, a!.id]);
    expect(starsNear(near, { x: 50 - HIT_RADIUS, y: 50 }, rect, zoomViewBox(1))).toHaveLength(1);
    expect(starsNear(near, { x: 300, y: 200 }, rect, zoomViewBox(1))).toEqual([]);
  });

  it("keeps a zoomed window inside the map", () => {
    expect(zoomViewBox(2, { x: 0, y: 420 })).toEqual({ x: 0, y: 210, width: 360, height: 210 });
  });
});

function Index() {
  const [segment, setSegment] = useState<TasteGroupId>("map");
  return (
    <main>
      <div data-segment={segment}>
        <PeopleSectionNav locale="en" segment={segment} onSegmentChange={setSegment} />
        {TASTE_GROUPS.map((id) => (
          <div key={id} data-taste-group={id} tabIndex={-1} />
        ))}
      </div>
    </main>
  );
}

describe("taste groups on a phone", () => {
  it("switches the shown group", () => {
    render(<Index />);
    fireEvent.click(screen.getByTestId("people-taste-index-rules"));
    expect(document.querySelector("[data-segment]")!.getAttribute("data-segment")).toBe("rules");
    expect(screen.getByTestId("people-taste-index-rules").getAttribute("aria-current")).toBe("true");
    expect((document.activeElement as HTMLElement).dataset.tasteGroup).toBe("rules");
  });
});

describe("folded roster styles", () => {
  it("shows the phone button after the rule that hides it", () => {
    const css = readFileSync("src/views/people/peopleLayout.css", "utf8").replace(/\r\n/g, "\n");
    const hidden = css.indexOf(".rt-expand,\n.rt-weight-now {");
    expect(hidden).toBeGreaterThan(-1);
    expect(css.indexOf(".rt-expand {\n      display: inline-flex")).toBeGreaterThan(hidden);
  });
});

describe("panel entrance", () => {
  it("never starts invisible, and is off under reduced motion", () => {
    const css = readFileSync("src/views/people/peopleLayout.css", "utf8");
    const frames = css.slice(css.indexOf("@keyframes people-reveal"), css.indexOf(".people-panel {"));
    expect(Number(/opacity:\s*([\d.]+)/.exec(frames)![1])).toBeGreaterThanOrEqual(0.5);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.people-panel\s*\{\s*animation: none/);
  });
});
