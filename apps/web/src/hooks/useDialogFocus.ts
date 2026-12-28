import { useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from "react";
import { registerBackLayer } from "../lib/backNavigation";

/**
 * Shared focus management for modal surfaces (slide-over drawer, shortcut sheet…).
 *
 * While `open` is true the hook:
 *  - remembers the element that had focus and restores it on close,
 *  - moves focus into the panel (the panel should carry `tabIndex={-1}`),
 *  - traps Tab / Shift+Tab inside the panel,
 *  - closes on Escape (unless the event was already handled via preventDefault),
 *  - makes the background app chrome (`[data-app-chrome]`) and any lower dialog inert.
 *
 * Several dialogs can be stacked; only the topmost one reacts to keys.
 */

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const CHROME_SELECTOR = "[data-app-chrome]";
const RETURN_FALLBACK_SELECTOR = "[data-dialog-return-fallback]";

interface DialogEntry {
  id: number;
  el: HTMLElement;
}

const dialogStack: DialogEntry[] = [];
const inertCounts = new Map<HTMLElement, number>();
let nextDialogId = 1;

function retainInert(el: HTMLElement): void {
  const n = inertCounts.get(el) ?? 0;
  inertCounts.set(el, n + 1);
  if (n === 0) el.inert = true;
}

function releaseInert(el: HTMLElement): void {
  const n = inertCounts.get(el) ?? 0;
  if (n <= 1) {
    inertCounts.delete(el);
    el.inert = false;
  } else {
    inertCounts.set(el, n - 1);
  }
}

export function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      !el.closest('[aria-hidden="true"]') &&
      !el.closest("[inert]"),
  );
}

/** True when `el` is the topmost open dialog managed by `useDialogFocus`. */
export function isTopmostDialog(el: HTMLElement | null): boolean {
  if (!el) return false;
  const top = dialogStack[dialogStack.length - 1];
  return Boolean(top && top.el === el);
}

export interface ReturnFocusContext {
  /** The element that had focus when the dialog opened. */
  previouslyFocused: HTMLElement | null;
  /** The dialog panel that is closing. */
  panel: HTMLElement;
}

export interface UseDialogFocusOptions {
  /** Called when Escape is pressed on the topmost dialog. */
  onClose?: () => void;
  /**
   * Optional resolver consulted on close (only when no lower dialog remains).
   * Lets a caller point focus at the control that logically opened the dialog
   * when the browser's previously focused element is not that control (for
   * example Enter on the list body) or no longer exists. Return null to use
   * the default restore behaviour.
   */
  getReturnFocus?: (context: ReturnFocusContext) => HTMLElement | null | undefined;
}

/** Tries to focus `el`, returning false when it cannot take focus. */
function focusReturnTarget(el: HTMLElement | null): boolean {
  if (!el || el === document.body || el === document.documentElement) return false;
  if (!document.contains(el)) return false;
  if (el.closest("[inert]")) return false;
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

export function useDialogFocus<T extends HTMLElement = HTMLElement>(
  open: boolean,
  options: UseDialogFocusOptions = {},
): RefObject<T | null> {
  const panelRef = useRef<T | null>(null);
  const onCloseRef = useRef(options.onClose);
  onCloseRef.current = options.onClose;
  const getReturnFocusRef = useRef(options.getReturnFocus);
  getReturnFocusRef.current = options.getReturnFocus;

  // An update from a layout effect makes React run the effect below before the dialog is painted.
  // Otherwise a key pressed the moment it appears finds nobody listening.
  const [, settle] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => {
    if (open) settle();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const entry: DialogEntry = { id: nextDialogId++, el: panel };

    // Everything behind this dialog becomes inert: app chrome + lower dialogs.
    const inerted: HTMLElement[] = [];
    document.querySelectorAll<HTMLElement>(CHROME_SELECTOR).forEach((el) => {
      if (el !== panel && !el.contains(panel)) inerted.push(el);
    });
    for (const lower of dialogStack) {
      if (lower.el !== panel && !lower.el.contains(panel)) inerted.push(lower.el);
    }
    inerted.forEach(retainInert);
    dialogStack.push(entry);

    if (!panel.hasAttribute("tabindex")) panel.setAttribute("tabindex", "-1");
    panel.focus({ preventScroll: true });

    const onKeyDown = (ev: KeyboardEvent) => {
      const top = dialogStack[dialogStack.length - 1];
      if (!top || top.id !== entry.id) return;

      if (ev.key === "Escape") {
        if (ev.defaultPrevented) return;
        ev.preventDefault();
        onCloseRef.current?.();
        return;
      }

      if (ev.key !== "Tab") return;
      const active = document.activeElement as HTMLElement | null;
      const focusable = getFocusable(panel);
      if (focusable.length === 0) {
        ev.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!active || !panel.contains(active) || active === panel) {
        ev.preventDefault();
        (ev.shiftKey ? last : first).focus();
      } else if (ev.shiftKey && active === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && active === last) {
        ev.preventDefault();
        first.focus();
      }
    };

    // If focus is dropped (e.g. the focused button unmounted), pull it back in.
    const onFocusIn = (ev: FocusEvent) => {
      const top = dialogStack[dialogStack.length - 1];
      if (!top || top.id !== entry.id) return;
      const target = ev.target as Node | null;
      if (target instanceof Element && target.closest("[data-dialog-allow]")) return;
      if (target && !panel.contains(target)) {
        panel.focus({ preventScroll: true });
      }
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);

    // "Back" is the Escape key sent to this dialog, so it takes the same steps: an open note or
    // menu inside closes first, and a dialog that guards its closing still does.
    const unregisterBack = registerBackLayer(() => {
      const active = document.activeElement;
      const target = active && panel.contains(active) ? active : panel;
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    return () => {
      unregisterBack();
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      const idx = dialogStack.findIndex((d) => d.id === entry.id);
      if (idx >= 0) dialogStack.splice(idx, 1);
      inerted.forEach(releaseInert);

      let restored = false;
      // A caller-specific return target (e.g. the row control that opened a
      // drawer) wins over the raw previously focused element, which may have
      // been <body> for keyboard-triggered openings.
      if (dialogStack.length === 0) {
        let candidate: HTMLElement | null | undefined = null;
        try {
          candidate = getReturnFocusRef.current?.({ previouslyFocused, panel });
        } catch {
          candidate = null;
        }
        if (candidate) restored = focusReturnTarget(candidate);
      }
      if (!restored) {
        const canRestore =
          previouslyFocused &&
          previouslyFocused !== document.body &&
          previouslyFocused !== document.documentElement &&
          document.contains(previouslyFocused) &&
          !previouslyFocused.closest("[inert]");
        if (canRestore) restored = focusReturnTarget(previouslyFocused);
      }
      if (!restored && dialogStack.length === 0) {
        focusReturnTarget(document.querySelector<HTMLElement>(RETURN_FALLBACK_SELECTOR));
      }
    };
  }, [open]);

  return panelRef;
}
