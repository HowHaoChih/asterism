// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StarChartEmpty, type StarChartEmptyVariant } from "../src/components/StarChartEmpty";
import { AvatarStack } from "../src/components/UserAvatar";
import { captureFlipRects, ghostExit, playFlip, prefersReducedMotion } from "../src/lib/motion";

interface FakeAnimation {
  target: HTMLElement;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
  cancel: ReturnType<typeof vi.fn>;
}

let played: FakeAnimation[] = [];
const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, "animate");

function setAnimate(value: unknown) {
  Object.defineProperty(Element.prototype, "animate", { value, configurable: true, writable: true });
}

function setReducedMotion(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches, media: query }));
}

function place(el: HTMLElement, top: number, height = 40) {
  el.getBoundingClientRect = () => new DOMRect(20, top, 300, height);
}

function mount(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.firstElementChild as HTMLElement;
}

const ghosts = () => [...document.body.querySelectorAll<HTMLElement>(":scope > [inert]")];
const FADE: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];

beforeEach(() => {
  played = [];
  vi.useFakeTimers();
  setReducedMotion(false);
  setAnimate(function (this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const animation: FakeAnimation = {
      target: this,
      keyframes,
      options,
      onfinish: null,
      oncancel: null,
      cancel: vi.fn(),
    };
    played.push(animation);
    return animation;
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (originalAnimate) Object.defineProperty(Element.prototype, "animate", originalAnimate);
  else delete (Element.prototype as { animate?: unknown }).animate;
});

describe("prefersReducedMotion", () => {
  it("follows the media query and tolerates a missing matchMedia", () => {
    expect(prefersReducedMotion()).toBe(false);
    setReducedMotion(true);
    expect(prefersReducedMotion()).toBe(true);
    vi.stubGlobal("matchMedia", undefined);
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe("ghostExit", () => {
  const drawer = () => {
    const el = mount(
      `<section id="d" role="dialog" tabindex="-1" data-testid="drawer" style="z-index: 50; transform: translateX(8px)">
        <div id="body" data-testid="body" tabindex="0"><input type="radio" name="tier" checked /></div>
      </section>`,
    );
    place(el, 12, 500);
    return el;
  };

  it("leaves an inert copy at the same place, invisible to queries and assistive tech", () => {
    const el = drawer();
    ghostExit(el, FADE);

    const [ghost] = ghosts();
    expect(ghosts()).toHaveLength(1);
    expect(ghost).not.toBe(el);
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(ghost.inert).toBe(true);
    expect(ghost.style).toMatchObject({
      position: "fixed",
      top: "12px",
      left: "20px",
      width: "300px",
      height: "500px",
      pointerEvents: "none",
      transform: "none",
      zIndex: "50",
    });
    for (const name of ["id", "data-testid", "role", "tabindex", "name"]) {
      expect(ghost.hasAttribute(name)).toBe(false);
      expect(ghost.querySelector(`[${name}]`)).toBeNull();
    }
    expect(screen.getAllByTestId("drawer")).toEqual([el]);
    expect(el.querySelector("input")!.checked).toBe(true);
  });

  it("takes the layer of the closest ancestor when the element sets none", () => {
    const outer = mount(`<div style="z-index: 40"><p>row</p></div>`);
    ghostExit(outer.querySelector("p"), FADE);
    expect(ghosts()[0].style.zIndex).toBe("40");
  });

  it("keeps the scroll position of the element and everything inside it", () => {
    const el = drawer();
    el.scrollTop = 30;
    el.querySelector<HTMLElement>("div")!.scrollTop = 420;
    ghostExit(el, FADE);
    expect(ghosts()[0].scrollTop).toBe(30);
    expect(ghosts()[0].querySelector("div")!.scrollTop).toBe(420);
  });

  it("uses the exit timing unless told otherwise", () => {
    const el = drawer();
    ghostExit(el, FADE);
    ghostExit(el, FADE, { duration: 100 });
    expect(played[0].keyframes).toBe(FADE);
    expect(played[0].options).toEqual({
      duration: 140,
      easing: "cubic-bezier(0.4, 0, 1, 1)",
      fill: "forwards",
    });
    expect(played[1].options.duration).toBe(100);
  });

  it.each(["onfinish", "oncancel"] as const)("removes the copy and its timer on %s", (event) => {
    ghostExit(drawer(), FADE);
    played[0][event]!();
    expect(ghosts()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("removes the copy after duration + 120ms when the animation never reports back", () => {
    ghostExit(drawer(), FADE);
    vi.advanceTimersByTime(259);
    expect(ghosts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(ghosts()).toHaveLength(0);
  });

  it("does nothing for null, detached elements, reduced motion or a missing animate()", () => {
    const el = drawer();
    ghostExit(null, FADE);
    ghostExit(document.createElement("div"), FADE);
    setReducedMotion(true);
    ghostExit(el, FADE);
    setReducedMotion(false);
    setAnimate(undefined);
    ghostExit(el, FADE);
    expect(ghosts()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("FLIP", () => {
  const rows = (count: number, top = (i: number) => i * 40) =>
    Array.from({ length: count }, (_, i) => {
      const row = mount("<div></div>");
      place(row, top(i));
      return row;
    });

  it("captures at most 16 rows and only those inside the viewport", () => {
    vi.stubGlobal("innerHeight", 200);
    const list = rows(10, (i) => i * 40 - 80);
    expect([...captureFlipRects(list).keys()]).toEqual(list.slice(2, 7));
    expect(captureFlipRects(list, false).size).toBe(10);
    expect(captureFlipRects(rows(30, () => 0)).size).toBe(16);
  });

  it("slides moved rows from the old position and skips shifts below half a pixel", () => {
    const [moved, still] = rows(2);
    const before = captureFlipRects([moved, still]);
    place(moved, -40);
    place(still, 40.4);
    playFlip(before);
    expect(played).toHaveLength(1);
    expect(played[0].target).toBe(moved);
    expect(played[0].keyframes).toEqual([
      { transform: "translateY(40px)" },
      { transform: "translateY(0)" },
    ]);
    expect(played[0].options).toEqual({ duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  });

  it("cancels a running FLIP before measuring the next one", () => {
    const [row] = rows(1);
    const first = captureFlipRects([row]);
    place(row, 80);
    playFlip(first);
    const second = captureFlipRects([row]);
    place(row, 120);
    playFlip(second, { duration: 90, easing: "linear" });
    expect(played[0].cancel).toHaveBeenCalledOnce();
    expect(played[1].options).toEqual({ duration: 90, easing: "linear" });
  });

  it("skips removed rows, reduced motion and a missing animate()", () => {
    const [gone, row] = rows(2);
    const before = captureFlipRects([gone, row]);
    gone.remove();
    place(gone, 400);
    playFlip(before);
    place(row, 400);
    setReducedMotion(true);
    playFlip(before);
    setReducedMotion(false);
    setAnimate(undefined);
    playFlip(before);
    expect(played).toHaveLength(0);
  });
});

describe("StarChartEmpty", () => {
  const variants: StarChartEmptyVariant[] = ["radar", "clusters", "triage-complete"];

  it.each(variants)("draws a hidden, still %s chart with exactly one amber star", (variant) => {
    const { container } = render(<StarChartEmpty variant={variant} title="Title" description="Copy" />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("viewBox")).toBe("0 0 200 120");
    expect(svg.querySelectorAll('[fill="var(--starlight)"]')).toHaveLength(1);
    expect(svg.querySelector("animate, animateTransform, polygon")).toBeNull();
    expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(screen.getByText("Title")).toBeTruthy();
    expect(screen.getByText("Copy")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("runs its single action", () => {
    const onAction = vi.fn();
    render(
      <StarChartEmpty variant="radar" title="T" description="D" actionLabel="Scan now" onAction={onAction} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Scan now" }));
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("shows the session tallies, zero included", () => {
    const stats = [
      { label: "Saved", value: 4 },
      { label: "Skipped", value: 0 },
    ];
    const { container } = render(
      <StarChartEmpty variant="triage-complete" title="T" description="D" stats={stats} />,
    );
    expect([...container.querySelectorAll("dl > div")].map((n) => n.textContent)).toEqual([
      "Saved4",
      "Skipped0",
    ]);
  });
});

describe("AvatarStack order", () => {
  it("puts the first face on top, inside its own stacking context", () => {
    const items = ["ada", "bob", "cyd", "dan"].map((login) => ({ login }));
    const { container, getByRole } = render(<AvatarStack items={items} max={3} />);
    const faces = [...container.querySelectorAll<HTMLElement>("[data-avatar]")];
    expect(faces.map((face) => face.style.zIndex)).toEqual(["3", "2", "1"]);
    expect(getByRole("img").classList.contains("isolate")).toBe(true);
  });
});
