// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CelestialEmptyState, type CelestialMarkName } from "./CelestialEmptyState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MARKS: CelestialMarkName[] = ["telescope", "constellation", "archive", "signal"];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  document.body.innerHTML = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

function render(element: ReactElement) {
  act(() => root.render(element));
}

describe("CelestialEmptyState", () => {
  it.each(MARKS)("renders the %s mark as a decorative, currentColor line drawing", (mark) => {
    render(<CelestialEmptyState mark={mark} title="Nothing yet" />);
    const wrapper = container.querySelector(".celestial-empty") as HTMLElement;
    expect(wrapper.dataset.mark).toBe(mark);
    const svg = wrapper.querySelector("svg") as SVGElement;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("viewBox")).toBe("0 0 96 96");
    const strokes = Array.from(svg.querySelectorAll("[stroke]"));
    expect(strokes.length).toBeGreaterThan(0);
    for (const el of strokes) {
      const stroke = el.getAttribute("stroke");
      expect(stroke === "currentColor" || stroke === "none").toBe(true);
    }
  });

  it("keeps each mark small enough to stay under the 1.5 KB budget", () => {
    for (const mark of MARKS) {
      render(<CelestialEmptyState mark={mark} title="t" />);
      const svg = container.querySelector("svg") as SVGElement;
      expect(svg.outerHTML.length).toBeLessThan(1500);
      act(() => root.render(<div />));
    }
  });

  it("renders the title as a paragraph by default and as a heading when asked", () => {
    render(<CelestialEmptyState mark="archive" title="Plain" />);
    expect(container.querySelector("p.celestial-empty__title")?.textContent).toBe("Plain");
    expect(container.querySelector("h2")).toBeNull();

    render(<CelestialEmptyState mark="archive" title="Heading" titleAs="h2" />);
    expect(container.querySelector("h2.celestial-empty__title")?.textContent).toBe("Heading");
  });

  it("renders the description only when given", () => {
    render(<CelestialEmptyState mark="signal" title="T" />);
    expect(container.querySelector(".celestial-empty__body")).toBeNull();

    render(<CelestialEmptyState mark="signal" title="T" description="Body copy" />);
    expect(container.querySelector(".celestial-empty__body")?.textContent).toBe("Body copy");
  });

  it("passes the caller's test id, class and a single action through unchanged", () => {
    const onClick = vi.fn();
    render(
      <CelestialEmptyState
        mark="telescope"
        title="T"
        className="people-empty"
        data-testid="people-empty-discover"
        action={
          <button type="button" data-testid="go" onClick={onClick}>
            Go
          </button>
        }
      />,
    );
    const wrapper = container.querySelector('[data-testid="people-empty-discover"]') as HTMLElement;
    expect(wrapper.classList.contains("people-empty")).toBe(true);
    expect(wrapper.classList.contains("celestial-empty")).toBe(true);

    const button = container.querySelector('[data-testid="go"]') as HTMLButtonElement;
    act(() => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("omits the action slot when no action is given", () => {
    render(<CelestialEmptyState mark="constellation" title="T" />);
    expect(container.querySelector(".celestial-empty__action")).toBeNull();
  });
});
