import { useRef, useState, type PointerEvent } from "react";
import type { DecisionKind } from "@asterism/core";

const DEAD_ZONE = 12;
const COMMIT_DISTANCE = 88;
const MAX_OFFSET = 124;

export function useSwipeTriage(onDecide: (kind: DecisionKind) => void) {
  const gesture = useRef<{ id: number; x: number; y: number; locked: boolean } | null>(null);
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
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, locked: false };
      },
      onPointerMove(event: PointerEvent<HTMLLIElement>) {
        const active = gesture.current;
        if (!active || event.pointerId !== active.id) return;
        const dx = event.clientX - active.x;
        const dy = Math.abs(event.clientY - active.y);
        if (!active.locked) {
          if (Math.max(Math.abs(dx), dy) < DEAD_ZONE) return;
          if (Math.abs(dx) <= dy * 1.5) {
            reset();
            return;
          }
          active.locked = true;
          // Move capture off the original tap target once this becomes a drag.
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        setOffset(Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, dx)));
      },
      onPointerUp(event: PointerEvent<HTMLLIElement>) {
        const active = gesture.current;
        if (!active || event.pointerId !== active.id) return;
        const dx = event.clientX - active.x;
        reset();
        const dy = Math.abs(event.clientY - active.y);
        if (active.locked && Math.abs(dx) >= COMMIT_DISTANCE && Math.abs(dx) > dy * 1.5) {
          onDecide(dx > 0 ? "keep" : "skip");
        }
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
