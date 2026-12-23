import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { clampSelectedIndex, nextSelectedIndex, shouldCaptureArrowKeys } from "../explore/helpers";

/** Dialogs, menus and popovers own the keyboard while they are open. */
const OVERLAY_SELECTOR = '[aria-modal="true"], [role="dialog"], [role="menu"], [data-popover]';
/** Inputs that take no text: a checkbox or a weight that was just clicked must not mute the list. */
const TEXTLESS_INPUTS = new Set(["checkbox", "radio", "button"]);

function takesTyping(target: HTMLElement | null): boolean {
  if (!target) return false;
  if (target instanceof HTMLInputElement) return !TEXTLESS_INPUTS.has(target.type);
  return /^(TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
}

/**
 * The key of a list shortcut (letters in lower case), or null when the event belongs to the
 * browser, a field, an open overlay or an inline confirmation.
 */
export function listShortcutKey(ev: KeyboardEvent): string | null {
  if (ev.defaultPrevented || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) return null;
  // Some layouts need Shift for "/" and for the digits.
  if (ev.shiftKey && !/^[/\d]$/.test(ev.key)) return null;
  const target = ev.target instanceof HTMLElement ? ev.target : null;
  if (takesTyping(target) || target?.closest('[role="alertdialog"]')) return null;
  if (document.querySelector(OVERLAY_SELECTOR)) return null;
  return ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
}

export function useWindowKeydown(handler: (ev: KeyboardEvent) => void): void {
  const stable = useStableCallback(handler);
  useEffect(() => {
    window.addEventListener("keydown", stable);
    return () => window.removeEventListener("keydown", stable);
  }, [stable]);
}

interface KeyboardListOptions<E extends HTMLElement> {
  /** Every row in display order, mounted or not. */
  keys: readonly string[];
  /** Identifies the filter and sort order; another list starts at its first row. */
  listKey: string;
  /** The direct parent of the rows; the current row carries `data-current="true"`. */
  listRef: RefObject<E | null>;
  /** Runs with every keyboard move, before the row is scrolled into view. */
  onMove?: (index: number) => void;
  /** Handles the keys that are not navigation. Never called for a held key. */
  onKey: (key: string, ev: KeyboardEvent) => void;
}

/**
 * A current row that J / K and the arrow keys move, without any animation.
 *
 * While the keyboard drives, the list carries `data-input="keyboard"`, so the stylesheet can
 * ignore a cursor that merely rests on a row. A real pointer movement removes it.
 */
export function useKeyboardList<E extends HTMLElement>({
  keys,
  listKey,
  listRef,
  onMove,
  onKey,
}: KeyboardListOptions<E>) {
  const [current, setCurrent] = useState({ listKey, key: "", index: 0 });
  const [scrollTick, setScrollTick] = useState(0);

  // The key follows its row through a re-sort. When the row leaves, the next one takes its place.
  let index = 0;
  if (current.listKey === listKey) {
    const found = keys.indexOf(current.key);
    index = found >= 0 ? found : clampSelectedIndex(current.index, keys.length);
  }

  const select = useStableCallback((key: string) => {
    const next = keys.indexOf(key);
    if (next >= 0 && (next !== index || current.key !== key)) {
      setCurrent({ listKey, key, index: next });
    }
  });

  const currentRow = () =>
    listRef.current?.querySelector<HTMLElement>(':scope > [data-current="true"]') ?? null;
  const reveal = () => currentRow()?.scrollIntoView({ block: "nearest", behavior: "instant" });

  useWindowKeydown((ev) => {
    const key = listShortcutKey(ev);
    if (!key || keys.length === 0) return;
    const target = ev.target as HTMLElement | null;
    const arrows = shouldCaptureArrowKeys(target);
    const delta =
      key === "j" || (key === "ArrowDown" && arrows)
        ? 1
        : key === "k" || (key === "ArrowUp" && arrows)
          ? -1
          : 0;
    if (delta === 0) {
      if (!ev.repeat) onKey(key, ev);
      return;
    }
    ev.preventDefault();
    const next = nextSelectedIndex(index, keys.length, delta);
    // Straight to the DOM: a state would re-render every row.
    if (listRef.current) listRef.current.dataset.input = "keyboard";
    setCurrent({ listKey, key: keys[next], index: next });
    setScrollTick((tick) => tick + 1);
    onMove?.(next);
  });

  // Before paint, so a move past the mounted page never flashes.
  useLayoutEffect(() => {
    if (scrollTick === 0) return;
    reveal();
    // Focus left on a button of the previous row would be out of step with the current one.
    const list = listRef.current;
    const active = document.activeElement;
    if (list && active !== list && list.contains(active)) list.focus({ preventScroll: true });
  }, [scrollTick]);

  // On the window: rows that scroll under a resting cursor report its last position again,
  // which is only known when the movements outside the list were seen as well.
  useEffect(() => {
    let last: { x: number; y: number } | null = null;
    const onMouseMove = ({ clientX: x, clientY: y }: MouseEvent) => {
      const moved = last !== null && (Math.abs(last.x - x) >= 1 || Math.abs(last.y - y) >= 1);
      if (last && !moved) return;
      last = { x, y };
      if (moved) delete listRef.current?.dataset.input;
    };
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    return () => window.removeEventListener("mousemove", onMouseMove);
  }, [listRef]);

  /** Marks the keyboard as the driver and returns the current row, scrolled into view. */
  const beginAction = (): HTMLElement | null => {
    if (listRef.current) listRef.current.dataset.input = "keyboard";
    reveal();
    return currentRow();
  };

  return { index, select, beginAction };
}
