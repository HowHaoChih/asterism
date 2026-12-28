import { useRef, useState, type PointerEvent } from "react";
import type { DecisionKind } from "@asterism/core";

const DEAD_ZONE = 12;
const COMMIT_DISTANCE = 88;
/** A flick decides earlier, but only once it clearly left the place of the tap. */
const FLICK_DISTANCE = 64;
const FLICK_SPEED = 0.5; // px per ms
/** Speed is measured over the end of the gesture only. */
const SPEED_WINDOW_MS = 80;
/** How far a row can be pulled past the commit distance, however long the finger travels. */
const MAX_STRETCH = 56;
/** A finger that lands right after a scroll stops the list; it does not judge a row. */
const SCROLL_REST_MS = 100;

let lastScrollAt = Number.NEGATIVE_INFINITY;
if (typeof document !== "undefined") {
  document.addEventListener("scroll", () => { lastScrollAt = performance.now(); }, { capture: true, passive: true });
}

/** Follows the finger 1:1 up to the commit distance, then ever more slowly. */
export function dampSwipe(dx: number): number {
  const over = Math.abs(dx) - COMMIT_DISTANCE;
  if (over <= 0) return dx;
  return Math.sign(dx) * (COMMIT_DISTANCE + (over * MAX_STRETCH) / (over + MAX_STRETCH));
}

/** What letting go at `dx` with `speed` (px per ms, signed) means. */
export function swipeDecision(dx: number, speed: number): DecisionKind | null {
  const direction = Math.sign(dx);
  // Moving back at the end is a change of mind.
  if (speed * direction <= -FLICK_SPEED) return null;
  const distance = speed * direction >= FLICK_SPEED ? FLICK_DISTANCE : COMMIT_DISTANCE;
  if (Math.abs(dx) < distance) return null;
  return direction > 0 ? "keep" : "skip";
}

interface Gesture {
  id: number;
  x: number;
  y: number;
  locked: boolean;
  scroller: Element | null;
  scrollTop: number;
  samples: Array<{ x: number; at: number }>;
}

export function useSwipeTriage(onDecide: (kind: DecisionKind) => void) {
  const gesture = useRef<Gesture | null>(null);
  const [offset, setOffset] = useState(0);
  const reset = () => {
    gesture.current = null;
    setOffset(0);
  };

  return {
    offset,
    ready: Math.abs(offset) >= COMMIT_DISTANCE,
    handlers: {
      onPointerDown(event: PointerEvent<HTMLLIElement>) {
        if (event.pointerType !== "touch") return;
        if (!event.isPrimary) {
          reset();
          return;
        }
        if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
        if (performance.now() - lastScrollAt < SCROLL_REST_MS) return;
        const scroller = event.currentTarget.closest("main");
        gesture.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          locked: false,
          scroller,
          scrollTop: scroller?.scrollTop ?? 0,
          samples: [{ x: event.clientX, at: event.timeStamp }],
        };
      },
      onPointerMove(event: PointerEvent<HTMLLIElement>) {
        const active = gesture.current;
        if (!active || event.pointerId !== active.id) return;
        const dx = event.clientX - active.x;
        const dy = Math.abs(event.clientY - active.y);
        if (!active.locked) {
          if (Math.max(Math.abs(dx), dy) < DEAD_ZONE) return;
          const scrolled = (active.scroller?.scrollTop ?? 0) !== active.scrollTop;
          if (scrolled || Math.abs(dx) <= dy * 1.5) {
            reset();
            return;
          }
          active.locked = true;
          // Move capture off the original tap target once this becomes a drag.
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        active.samples = active.samples.filter(({ at }) => event.timeStamp - at <= SPEED_WINDOW_MS);
        active.samples.push({ x: event.clientX, at: event.timeStamp });
        setOffset(dampSwipe(dx));
      },
      onPointerUp(event: PointerEvent<HTMLLIElement>) {
        const active = gesture.current;
        if (!active || event.pointerId !== active.id) return;
        const dx = event.clientX - active.x;
        const dy = Math.abs(event.clientY - active.y);
        reset();
        if (!active.locked || Math.abs(dx) <= dy * 1.5) return;
        // A finger that rested before it let go has no recent samples, so no speed.
        const start = active.samples.find(({ at }) => event.timeStamp - at <= SPEED_WINDOW_MS);
        const elapsed = start ? event.timeStamp - start.at : 0;
        const kind = swipeDecision(dx, start && elapsed > 0 ? (event.clientX - start.x) / elapsed : 0);
        if (kind) onDecide(kind);
      },
      onPointerCancel(event: PointerEvent<HTMLLIElement>) {
        if (gesture.current?.id === event.pointerId) reset();
      },
      onLostPointerCapture(event: PointerEvent<HTMLLIElement>) {
        if (event.target === event.currentTarget && gesture.current?.id === event.pointerId) reset();
      },
    },
  };
}
