import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useStableCallback } from "../hooks/useStableCallback";
import { useViewportFrame } from "./useProgressiveWindow";

/** Lists up to this long are kept complete; taking rows out of them saves nothing. */
export const COMPLETE_ROWS = 80;
/** Rows come and go in groups of this size, so most scroll events change nothing. */
export const ROW_CHUNK = 10;
/** How far above and below the visible area rows stay in the page. */
const OVERSCAN_PX = 1000;

/** Rows from `start` up to, but not including, `end`. */
export interface RowRange {
  start: number;
  end: number;
}

/** A run of rows in the page, or the empty space that stands in for a run that is not. */
export type RowSegment = RowRange & ({ kind: "rows" } | { kind: "gap"; height: number });

/** The range widened to whole groups of rows. */
export function chunkRange(first: number, last: number): RowRange {
  return {
    start: Math.max(0, Math.floor(first / ROW_CHUNK) * ROW_CHUNK),
    end: (Math.floor(last / ROW_CHUNK) + 1) * ROW_CHUNK,
  };
}

/** Splits `total` rows into the given ranges, which may overlap, and the gaps between them. */
export function segmentRows(
  total: number,
  ranges: readonly RowRange[],
  heightOf: (range: RowRange) => number,
): RowSegment[] {
  const segments: RowSegment[] = [];
  let at = 0;
  const gapTo = (end: number) => {
    if (end > at) segments.push({ kind: "gap", start: at, end, height: heightOf({ start: at, end }) });
  };
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const start = Math.max(range.start, at);
    const end = Math.min(range.end, total);
    if (end <= start) continue;
    const previous = segments.at(-1);
    if (start === at && previous?.kind === "rows") previous.end = end;
    else {
      gapTo(start);
      segments.push({ kind: "rows", start, end });
    }
    at = end;
  }
  gapTo(total);
  return segments;
}

function median(values: number[]): number {
  return values.length === 0 ? 0 : values.sort((a, b) => a - b)[values.length >> 1];
}

/** Heights by row, as last seen on the page. They outlive the row elements. */
export class RowHeights {
  private readonly known = new Map<string, number>();
  /** What a row that was never on the page is taken to measure; 0 until one was. */
  typical = 0;
  /** Goes up when the heights of rows that are not on the page changed. */
  shifts = 0;

  of(key: string): number {
    return this.known.get(key) ?? this.typical;
  }

  record(measured: ReadonlyArray<readonly [key: string, height: number]>): void {
    if (measured.length === 0) return;
    // Another density or text size changes every row alike, also the ones that are not there.
    const shift = median(
      measured.flatMap(([key, height]) => {
        const before = this.known.get(key);
        return before === undefined ? [] : [height - before];
      }),
    );
    if (shift !== 0) {
      this.shifts += 1;
      for (const [key, height] of this.known) this.known.set(key, height + shift);
    }
    for (const [key, height] of measured) this.known.set(key, height);
    this.typical = median(measured.map(([, height]) => height));
  }
}

interface RowWindow {
  /** The rows around the visible area; null while the list is complete. */
  view: RowRange | null;
  /** Keys of rows away from it that are in use. */
  held: readonly string[];
  /** `RowHeights.shifts`: the same rows need another render when the space between them changed. */
  shifts: number;
}

const COMPLETE: RowWindow = { view: null, held: [], shifts: 0 };

function sameWindow(a: RowWindow, b: RowWindow): boolean {
  return (
    a.view?.start === b.view?.start &&
    a.view?.end === b.view?.end &&
    a.shifts === b.shifts &&
    a.held.length === b.held.length &&
    a.held.every((key, i) => key === b.held[i])
  );
}

interface RowWindowOptions<E extends HTMLElement> {
  /** The keys of all rows in display order. */
  keys: readonly string[];
  /** How many of them the list has so far, from the top; see `useProgressiveWindow`. */
  total: number;
  /** The direct parent of the rows. It renders one element per row and per gap, and no others. */
  listRef: RefObject<E | null>;
  /** This row and its neighbours are always there, so the keyboard can move from it. */
  current?: number;
  /** Matches what only an open row contains. Such a row stays, and with it what was typed. */
  openSelector?: string;
}

/**
 * Keeps only the rows around the visible area in the page, and empty space of the same height for
 * the others. The list is as tall as before, so the scrollbar and everything on screen hold still.
 *
 * Short lists stay complete, and so does a list without a layout, such as one in a unit test.
 */
export function useRowWindow<E extends HTMLElement>({
  keys,
  total,
  listRef,
  current,
  openSelector,
}: RowWindowOptions<E>): RowSegment[] {
  const [heights] = useState(() => new RowHeights());
  const [{ view, held }, setWindow] = useState(COMPLETE);

  const heightOf = ({ start, end }: RowRange) => {
    let sum = 0;
    for (let i = start; i < end; i += 1) sum += heights.of(keys[i]);
    return sum;
  };
  const ranges: RowRange[] = [];
  if (total <= COMPLETE_ROWS || heights.typical === 0) ranges.push({ start: 0, end: total });
  else {
    ranges.push(view ?? { start: 0, end: COMPLETE_ROWS });
    if (current !== undefined) ranges.push(chunkRange(current - 1, current + 1));
    for (const key of held) {
      const index = keys.indexOf(key);
      if (index >= 0) ranges.push(chunkRange(index, index));
    }
  }
  const segments = segmentRows(total, ranges, heightOf);

  const update = useStableCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const measured: Array<[string, number]> = [];
    const open: string[] = [];
    let child = list.firstElementChild;
    for (const segment of segments) {
      if (segment.kind === "gap") {
        child = child?.nextElementSibling ?? null;
        continue;
      }
      for (let i = segment.start; child && i < segment.end; i += 1) {
        const { height } = child.getBoundingClientRect();
        if (height > 0) measured.push([keys[i], height]);
        const isOpen =
          child.contains(document.activeElement) ||
          (openSelector !== undefined && child.querySelector(openSelector) !== null);
        if (isOpen) open.push(keys[i]);
        child = child.nextElementSibling;
      }
    }
    // A list that is not displayed has no visible area to follow.
    if (measured.length === 0) return;
    heights.record(measured);

    let next = COMPLETE;
    if (total > COMPLETE_ROWS) {
      const { top } = list.getBoundingClientRect();
      const from = -OVERSCAN_PX - top;
      const to = window.innerHeight + OVERSCAN_PX - top;
      let first = total - 1;
      let last = 0;
      for (let i = 0, y = 0; i < total && y < to; i += 1) {
        y += heights.of(keys[i]);
        if (y > from && i < first) first = i;
        last = i;
      }
      next = { view: chunkRange(Math.min(first, last), last), held: open, shifts: heights.shifts };
    }
    setWindow((previous) => (sameWindow(previous, next) ? previous : next));
  });

  useLayoutEffect(update, [keys, total, update]);
  // At once: rendered after the paint, the rows would be a frame late.
  useViewportFrame(() => flushSync(update));

  // Another density, a wrapped line or an open editor changes the list without any scrolling.
  const hasList = total > 0;
  useEffect(() => {
    const list = listRef.current;
    if (!hasList || !list || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    // In the next frame, since a change made here would make the observer report itself.
    const observer = new ResizeObserver(() => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        flushSync(update);
      });
    });
    observer.observe(list);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [hasList, listRef, update]);

  return segments;
}
