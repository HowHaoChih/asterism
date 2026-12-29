import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";

/** Room around a control for its focus ring and its touch target, in px. */
const CONTROL_MARGIN = 12;
const ROW_SELECTOR = ".library-row";

interface ClearOfBatchBarOptions {
  /** Holds the list and the bar. */
  sectionRef: RefObject<HTMLElement | null>;
  barRef: RefObject<HTMLElement | null>;
  shown: boolean;
}

/**
 * Keeps the bar from covering what the user works on: the row just picked, and any control that
 * takes the focus while the bar is there. Measures the bar as it is, because its buttons wrap.
 * Scrolls only when the control is covered, and then no further than its row needs.
 *
 * Returns a function to call with the control that is about to be picked.
 */
export function useClearOfBatchBar({ sectionRef, barRef, shown }: ClearOfBatchBarOptions) {
  /** The control to keep in sight. */
  const anchorRef = useRef<HTMLElement | null>(null);
  /** False once the user scrolled it away: a bar that grows must not fetch it back. */
  const inSightRef = useRef(false);

  /** How far to scroll to uncover the control; positive is down. */
  const covered = (control: HTMLElement): number => {
    const bar = barRef.current;
    if (!bar) return 0;
    const barTop = bar.getBoundingClientRect().top;
    const box = control.getBoundingClientRect();
    const row = control.closest<HTMLElement>(ROW_SELECTOR);
    const rowBox = row?.getBoundingClientRect() ?? box;
    // The rows know how much is pinned above them; J and K rely on the same margin.
    const margin = row ? parseFloat(getComputedStyle(row).scrollMarginTop) || 0 : 0;
    const top = (control.closest("main")?.getBoundingClientRect().top ?? 0) + margin;
    const least = box.bottom + CONTROL_MARGIN - barTop;
    if (least > 0) {
      const wanted = Math.max(rowBox.bottom + CONTROL_MARGIN - barTop, least);
      // A row that does not fit in between keeps the control, not its own end, in sight.
      return Math.max(0, Math.min(wanted, rowBox.top - top), Math.min(least, box.top - top));
    }
    return row && box.top < top ? rowBox.top - top : 0;
  };

  const uncover = useStableCallback((control: HTMLElement) => {
    const distance = covered(control);
    if (Math.abs(distance) >= 1) {
      control.closest("main")?.scrollBy({ top: distance, behavior: "instant" });
    }
    inSightRef.current = true;
  });

  // The bar comes, or its text changes, in the same commit as the pick: before the next paint.
  const pickedRef = useRef(false);
  useLayoutEffect(() => {
    if (!pickedRef.current) return;
    pickedRef.current = false;
    if (shown && anchorRef.current?.isConnected) uncover(anchorRef.current);
  });

  useEffect(() => {
    const [section, bar] = [sectionRef.current, barRef.current];
    const scroller = section?.closest("main");
    if (!shown || !section || !bar || !scroller) return;

    const onFocus = ({ target }: FocusEvent) => {
      if (!(target instanceof HTMLElement) || bar.contains(target)) return;
      anchorRef.current = target;
      // Under a pressed mouse button nothing may move, or the click would land elsewhere.
      if (target.matches(":focus-visible")) uncover(target);
    };
    const onScroll = () => {
      const anchor = anchorRef.current;
      inSightRef.current = Boolean(anchor?.isConnected) && Math.abs(covered(anchor!)) < 1;
    };
    // Another width, font size or count: the bar may take one more line.
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (inSightRef.current && anchorRef.current?.isConnected) uncover(anchorRef.current);
          });
    observer?.observe(bar);
    observer?.observe(scroller);
    section.addEventListener("focusin", onFocus);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      anchorRef.current = null;
      inSightRef.current = false;
      observer?.disconnect();
      section.removeEventListener("focusin", onFocus);
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [barRef, sectionRef, shown, uncover]);

  return useStableCallback((control: HTMLElement | null | undefined) => {
    anchorRef.current = control ?? null;
    pickedRef.current = true;
  });
}
