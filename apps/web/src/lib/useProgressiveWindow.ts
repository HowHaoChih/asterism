import { useEffect, useRef, useState, type RefObject } from "react";
import { useStableCallback } from "../hooks/useStableCallback";

/** Rows of the first page: more than a screen, and more than most filtered lists have. */
export const WINDOW_PAGE_SIZE = 80;

/** How far below the visible area the end of the list may be before the next page is mounted. */
const NEAR_END_PX = 800;

/** Calls `onFrame` at most once per frame while anything scrolls or the window changes its size. */
export function useViewportFrame(onFrame: () => void): void {
  const stable = useStableCallback(onFrame);
  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        stable();
      });
    };
    // Scroll events do not bubble; capturing also sees the ones of the scrolling <main>.
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [stable]);
}

/**
 * Calls `onNearEnd` when scrolling brings the end of a list close to the visible area.
 *
 * `getEnd` returns the element after the last mounted row, or null when the list is complete.
 * Only scrolling and resizing trigger the check, so a list that was just opened stays at its
 * first page.
 */
function useNearEnd(getEnd: () => Element | null, onNearEnd: () => void): void {
  useViewportFrame(() => {
    const end = getEnd();
    if (end && end.getBoundingClientRect().top <= window.innerHeight + NEAR_END_PX) onNearEnd();
  });
}

interface ProgressiveWindowOptions {
  /** Number of rows in the whole list. */
  total: number;
  /** Identifies the tab, filter and sort order; another list starts at its first page. */
  resetKey: string;
  pageSize?: number;
}

export interface ProgressiveWindow<E extends Element> {
  /** How many rows to mount, from the top of the list. */
  mounted: number;
  /** Mounts one more page. */
  showMore: () => void;
  /** Mounts every page up to the one with row `index`. */
  ensureIndex: (index: number) => void;
  /** Goes on the element after the last row, which is only rendered while rows are missing. */
  endRef: RefObject<E | null>;
}

/**
 * Mounts a long list page by page: on scrolling, on request, or to reach a certain row.
 * Rows are only ever appended, so nothing above the visible area moves.
 */
export function useProgressiveWindow<E extends Element>({
  total,
  resetKey,
  pageSize = WINDOW_PAGE_SIZE,
}: ProgressiveWindowOptions): ProgressiveWindow<E> {
  const [grown, setGrown] = useState({ resetKey, size: pageSize });
  const endRef = useRef<E | null>(null);
  // During the render, not in an effect: that would first show the new list at the old size.
  if (grown.resetKey !== resetKey) setGrown({ resetKey, size: pageSize });
  const size = grown.resetKey === resetKey ? grown.size : pageSize;

  const showMore = useStableCallback(() =>
    setGrown((prev) => ({ ...prev, size: prev.size + pageSize })),
  );
  const ensureIndex = useStableCallback((index: number) =>
    setGrown((prev) =>
      index < prev.size ? prev : { ...prev, size: Math.ceil((index + 1) / pageSize) * pageSize },
    ),
  );
  useNearEnd(() => endRef.current, showMore);

  return { mounted: Math.min(size, total), showMore, ensureIndex, endRef };
}
