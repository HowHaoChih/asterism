import { useLayoutEffect, type RefObject } from "react";

/** Read by the toast of the app, which sits this much higher. */
const OFFSET_PROPERTY = "--batch-bar-offset";
const GAP = 8;

/** Lifts the toast above a bar at the bottom of the page, as tall as the bar happens to be. */
export function useBottomBarOffset(barRef: RefObject<HTMLElement | null>, shown: boolean): void {
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!shown || !bar) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty(OFFSET_PROPERTY, `${bar.offsetHeight + GAP}px`);
    measure();
    // Its buttons wrap on narrow screens.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(OFFSET_PROPERTY);
    };
  }, [barRef, shown]);
}
