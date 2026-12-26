import { useEffect, useRef, useState, type RefObject } from "react";

const DEAD_ZONE = 12;
const COMMIT_DISTANCE = 72;

export function usePullToRefresh(
  rootRef: RefObject<HTMLElement | null>,
  blocked: boolean,
  onRefresh: () => Promise<void> | void,
) {
  const latest = useRef({ blocked, onRefresh });
  latest.current = { blocked, onRefresh };
  const [distance, setDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const scroller = rootRef.current?.closest("main");
    if (!scroller) return;
    let pull: { id: number; x: number; y: number; locked: boolean } | null = null;
    let inFlight = false;
    let mounted = true;
    const canPull = () => (
      !latest.current.blocked && !inFlight && scroller.scrollTop <= 0 &&
      !document.querySelector('[aria-modal="true"]:not([aria-hidden="true"]), dialog[open]')
    );
    const reset = () => {
      pull = null;
      setDistance(0);
    };
    const start = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !canPull() ||
          (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]"))) {
        reset();
        return;
      }
      const touch = event.touches[0];
      pull = { id: touch.identifier, x: touch.clientX, y: touch.clientY, locked: false };
    };
    const move = (event: TouchEvent) => {
      if (!pull) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch.identifier !== pull.id || !canPull()) {
        reset();
        return;
      }
      const dx = Math.abs(touch.clientX - pull.x);
      const dy = touch.clientY - pull.y;
      if (!pull.locked) {
        if (Math.max(dx, Math.abs(dy)) < DEAD_ZONE) return;
        if (dy <= dx * 1.5) {
          reset();
          return;
        }
        pull.locked = true;
      }
      if (event.cancelable) event.preventDefault();
      setDistance(Math.max(0, Math.min(COMMIT_DISTANCE, dy)));
    };
    const end = (event: TouchEvent) => {
      const active = pull;
      reset();
      if (!active?.locked || !canPull() || event.touches.length) return;
      const touch = Array.from(event.changedTouches).find(({ identifier }) => identifier === active.id);
      if (!touch) return;
      const dy = touch.clientY - active.y;
      if (dy < COMMIT_DISTANCE || dy <= Math.abs(touch.clientX - active.x) * 1.5) return;
      inFlight = true;
      setFailed(false);
      setRefreshing(true);
      void (async () => {
        try {
          await latest.current.onRefresh();
        } catch {
          if (mounted) setFailed(true);
        } finally {
          inFlight = false;
          if (mounted) setRefreshing(false);
        }
      })();
    };

    scroller.addEventListener("touchstart", start, { passive: true });
    scroller.addEventListener("touchmove", move, { passive: false });
    scroller.addEventListener("touchend", end, { passive: true });
    scroller.addEventListener("touchcancel", reset, { passive: true });
    return () => {
      mounted = false;
      scroller.removeEventListener("touchstart", start);
      scroller.removeEventListener("touchmove", move);
      scroller.removeEventListener("touchend", end);
      scroller.removeEventListener("touchcancel", reset);
    };
  }, [rootRef]);

  const visibleDistance = blocked ? 0 : distance;
  return { distance: visibleDistance, ready: visibleDistance >= COMMIT_DISTANCE, refreshing, failed };
}
