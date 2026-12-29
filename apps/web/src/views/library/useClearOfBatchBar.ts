import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";

/** Room left between the row and the bar after a scroll, in px. */
const GAP = 12;
/** How far a focus ring reaches out of its control, and a touch target out of a checkbox, in px. */
const FOCUS_REACH = 4;
const TOUCH_REACH = 11;
const PINNED_SELECTOR = ":scope > :is(.library-bar, .library-filters)";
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
 * Scrolls only when the control itself is covered, and then no further than its row needs: on a wide
 * screen the bar is narrower than the list, and a checkbox beside it stays where it is.
 *
 * Returns a function to call with the control that is about to be picked.
 */
export function useClearOfBatchBar({ sectionRef, barRef, shown }: ClearOfBatchBarOptions) {
  /** The control to keep in sight. */
  const anchorRef = useRef<HTMLElement | null>(null);
  /** False once the user scrolled it away: a bar that grows must not fetch it back. */
  const inSightRef = useRef(false);

  /**
   * How far to scroll to uncover the control; positive is down. With `fold` a control that lies
   * below the visible part of the page counts as covered too.
   */
  const covered = (control: HTMLElement, fold = false): number => {
    const bar = barRef.current?.getBoundingClientRect();
    const view = control.closest("main")?.getBoundingClientRect();
    if (!bar || !view) return 0;
    const reach = window.matchMedia?.("(hover: none)").matches ? TOUCH_REACH : FOCUS_REACH;
    const box = control.getBoundingClientRect();
    const row = control.closest<HTMLElement>(ROW_SELECTOR);
    const rowBox = row?.getBoundingClientRect() ?? box;
    // The rows know how much is pinned above them; J and K rely on the same margin.
    const top = view.top + (row ? parseFloat(getComputedStyle(row).scrollMarginTop) || 0 : 0);

    const crosses = box.right + reach > bar.left && box.left - reach < bar.right;
    if ((crosses || fold) && box.bottom + (crosses ? reach : 0) > (crosses ? bar.top : view.bottom)) {
      const least = box.bottom + GAP - bar.top;
      const wanted = Math.max(rowBox.bottom + GAP - bar.top, least);
      // A row that does not fit in between keeps the control, not its own end, in sight.
      return Math.max(0, Math.min(wanted, rowBox.top - top), Math.min(least, box.top - top));
    }
    if (!row) return 0;
    const pinned = Array.from(sectionRef.current?.querySelectorAll(PINNED_SELECTOR) ?? []);
    const edge = Math.max(view.top, ...pinned.map((el) => el.getBoundingClientRect().bottom));
    return box.top < edge ? rowBox.top - top : 0;
  };

  const uncover = useStableCallback((control: HTMLElement, fold?: boolean) => {
    const distance = covered(control, fold);
    if (Math.abs(distance) >= 1) {
      control.closest("main")?.scrollBy({ top: distance, behavior: "instant" });
    }
    inSightRef.current = Math.abs(covered(control, true)) < 1;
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
      inSightRef.current = Boolean(anchor?.isConnected) && Math.abs(covered(anchor!, true)) < 1;
    };
    // Another width, font size or count: the bar may take one more line.
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (inSightRef.current && anchorRef.current?.isConnected) uncover(anchorRef.current, true);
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
