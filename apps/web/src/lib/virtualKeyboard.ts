/**
 * Watches `window.visualViewport` for an on-screen keyboard. While one is up, <html> carries
 * `data-keyboard="open"` and the visible area as CSS variables; styles/mobile.css does the rest.
 */

/** Less than this is browser chrome sliding in or out, not a keyboard. */
export const KEYBOARD_MIN_HEIGHT = 150;

export interface ViewportSample {
  /** `window.innerHeight` now. */
  layoutHeight: number;
  /** Tallest `innerHeight` seen at this width: some browsers shrink the layout itself. */
  baselineHeight: number;
  visualHeight: number;
  /** Pinch zoom also shrinks the visual viewport, and must not count. */
  scale: number;
  editableFocused: boolean;
  /** A mouse-driven window that got shorter has no keyboard. */
  coarsePointer: boolean;
  /**
   * Whether the keyboard was up a moment ago. It then stays "up" while the height is, even
   * without focus: tapping a button blurs the field, and the layout must not jump under the tap.
   */
  wasOpen: boolean;
}

export function isKeyboardOpen(sample: ViewportSample): boolean {
  if (!sample.editableFocused && !sample.wasOpen) return false;
  const full = sample.coarsePointer
    ? Math.max(sample.layoutHeight, sample.baselineHeight)
    : sample.layoutHeight;
  return full - sample.visualHeight * sample.scale > KEYBOARD_MIN_HEIGHT;
}

const NON_TEXT_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** True for the elements that bring up a keyboard. */
export function isEditable(el: Element | null): el is HTMLElement {
  if (!el) return false;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName === "INPUT") return !NON_TEXT_INPUTS.has((el as HTMLInputElement).type);
  return (el as HTMLElement).isContentEditable === true;
}

/** Does nothing where `visualViewport` is missing. Returns the uninstall function. */
export function installVirtualKeyboardWatcher(win: Window): () => void {
  const viewport = win.visualViewport;
  if (!viewport) return () => {};
  const doc = win.document;
  const root = doc.documentElement;
  let open = false;
  let width = win.innerWidth;
  let baseline = win.innerHeight;
  let revealFrame = 0;
  let blurTimer: number | undefined;

  const reveal = () => {
    win.cancelAnimationFrame(revealFrame);
    // One frame later the shrunken layout is in place.
    revealFrame = win.requestAnimationFrame(() => {
      const el = doc.activeElement;
      if (isEditable(el)) el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    });
  };

  const update = () => {
    if (win.innerWidth !== width) {
      width = win.innerWidth;
      baseline = win.innerHeight;
    }
    baseline = Math.max(baseline, win.innerHeight);
    const next = isKeyboardOpen({
      layoutHeight: win.innerHeight,
      baselineHeight: baseline,
      visualHeight: viewport.height,
      scale: viewport.scale || 1,
      editableFocused: isEditable(doc.activeElement),
      coarsePointer: Boolean(win.matchMedia?.("(pointer: coarse)").matches),
      wasOpen: open,
    });
    if (next) {
      root.style.setProperty("--vv-height", `${viewport.height}px`);
      root.style.setProperty("--vv-offset-top", `${viewport.offsetTop}px`);
      root.style.setProperty(
        "--keyboard-inset",
        `${Math.max(0, win.innerHeight - viewport.offsetTop - viewport.height)}px`,
      );
    }
    if (next === open) return;
    open = next;
    if (open) {
      root.dataset.keyboard = "open";
      reveal();
    } else {
      delete root.dataset.keyboard;
      root.style.removeProperty("--vv-height");
      root.style.removeProperty("--vv-offset-top");
      root.style.removeProperty("--keyboard-inset");
    }
  };

  const onFocusIn = () => {
    update();
    if (open) reveal();
  };
  const onFocusOut = () => {
    win.clearTimeout(blurTimer);
    blurTimer = win.setTimeout(update, 0);
  };

  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  win.addEventListener("resize", update);
  doc.addEventListener("focusin", onFocusIn);
  doc.addEventListener("focusout", onFocusOut);
  update();

  return () => {
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
    win.removeEventListener("resize", update);
    doc.removeEventListener("focusin", onFocusIn);
    doc.removeEventListener("focusout", onFocusOut);
    win.cancelAnimationFrame(revealFrame);
    win.clearTimeout(blurTimer);
    delete root.dataset.keyboard;
    root.style.removeProperty("--vv-height");
    root.style.removeProperty("--vv-offset-top");
    root.style.removeProperty("--keyboard-inset");
  };
}
