/**
 * Shared motion helpers on top of the Web Animations API. Everything here is decoration:
 * without a DOM, without `Element.animate`, or under reduced motion each call does nothing,
 * so callers can change state right away and never wait for an animation.
 */

/** Mirrors `--dur-exit` and `--ease-exit`; WAAPI cannot resolve custom properties. */
const EXIT_DURATION_MS = 140;
const EXIT_EASING = "cubic-bezier(0.4, 0, 1, 1)";
/** Extra time before a ghost is removed even if its animation never reports back. */
const GHOST_GRACE_MS = 120;

/** Mirrors `--ease-out`. */
const FLIP_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const FLIP_DURATION_MS = 180;
const FLIP_MAX_ROWS = 16;
const FLIP_MIN_SHIFT_PX = 0.5;

/**
 * Dropped from ghosts. `name` matters as much as the ids: a cloned checked radio would
 * otherwise join the live group and uncheck the original.
 */
const GHOST_STRIPPED_ATTRIBUTES = [
  "id",
  "data-testid",
  "role",
  "tabindex",
  "name",
  "autofocus",
  "aria-live",
  "aria-modal",
];

/** Inherited styles a ghost would lose by moving from its parent to `<body>`. */
const GHOST_INHERITED_STYLES = [
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "white-space",
];

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  // The choice made in Settings (lib/appearancePreferences) adds to the system's, never undoes it.
  if (document.documentElement.getAttribute("data-motion") === "reduce") return true;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
}

function canAnimate(el: Element): boolean {
  return typeof el.animate === "function";
}

/** The element's own z-index, or that of the closest ancestor that sets one. */
function layerOf(el: HTMLElement): string {
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const { zIndex } = getComputedStyle(node);
    if (zIndex && zIndex !== "auto") return zIndex;
  }
  return "auto";
}

/**
 * Plays an exit on an inert copy of `el`, so the real element can unmount immediately.
 * Call it while `el` is still in the document, before the state change that removes it.
 */
export function ghostExit(
  el: HTMLElement | null,
  keyframes: Keyframe[],
  options?: KeyframeAnimationOptions,
): void {
  if (!el || typeof document === "undefined" || prefersReducedMotion()) return;
  if (!el.isConnected || !canAnimate(el)) return;

  const rect = el.getBoundingClientRect();
  const computed = getComputedStyle(el);
  const inherited = GHOST_INHERITED_STYLES.map(
    (name) => [name, computed.getPropertyValue(name)] as const,
  );
  const zIndex = layerOf(el);
  const sources = [el, ...el.querySelectorAll<HTMLElement>("*")];
  const scrolled = sources.flatMap((node, index) =>
    node.scrollTop || node.scrollLeft
      ? [{ index, top: node.scrollTop, left: node.scrollLeft }]
      : [],
  );

  const clone = el.cloneNode(true) as HTMLElement;
  const copies = [clone, ...clone.querySelectorAll<HTMLElement>("*")];
  for (const node of copies) {
    for (const name of GHOST_STRIPPED_ATTRIBUTES) node.removeAttribute(name);
  }
  clone.setAttribute("aria-hidden", "true");
  clone.setAttribute("inert", "");
  clone.inert = true;

  for (const [name, value] of inherited) {
    if (value) clone.style.setProperty(name, value);
  }
  // The rect already includes every transform, so the copy must not apply them again.
  Object.assign(clone.style, {
    position: "fixed",
    top: `${rect.top}px`,
    left: `${rect.left}px`,
    right: "auto",
    bottom: "auto",
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    minWidth: "0",
    minHeight: "0",
    maxWidth: "none",
    maxHeight: "none",
    margin: "0",
    boxSizing: "border-box",
    transform: "none",
    translate: "none",
    scale: "none",
    rotate: "none",
    pointerEvents: "none",
    zIndex,
  });

  document.body.appendChild(clone);
  for (const { index, top, left } of scrolled) {
    copies[index].scrollTop = top;
    copies[index].scrollLeft = left;
  }
  // Mounting restarts CSS entrance animations; a ghost must only ever leave.
  for (const entrance of clone.getAnimations?.({ subtree: true }) ?? []) entrance.cancel();

  const timing: KeyframeAnimationOptions = {
    duration: EXIT_DURATION_MS,
    easing: EXIT_EASING,
    fill: "forwards",
    ...options,
  };
  const duration = typeof timing.duration === "number" ? timing.duration : EXIT_DURATION_MS;
  // Armed before animate(), so even rejected keyframes cannot leave a ghost behind.
  const fallback = setTimeout(() => clone.remove(), (timing.delay ?? 0) + duration + GHOST_GRACE_MS);
  const cleanUp = () => {
    clearTimeout(fallback);
    clone.remove();
  };
  const animation = clone.animate(keyframes, timing);
  animation.onfinish = cleanUp;
  animation.oncancel = cleanUp;
}

const runningFlips = new WeakMap<HTMLElement, Animation>();

/**
 * FLIP step one: remember where rows are before the list changes. By default only the first
 * 16 rows inside the viewport count; with `viewportOnly = false` the caller picks the rows.
 */
export function captureFlipRects(
  elements: Iterable<HTMLElement>,
  viewportOnly = true,
): Map<HTMLElement, DOMRect> {
  const rects = new Map<HTMLElement, DOMRect>();
  if (typeof window === "undefined") return rects;
  for (const el of elements) {
    if (viewportOnly && rects.size >= FLIP_MAX_ROWS) break;
    const rect = el.getBoundingClientRect();
    if (viewportOnly && (rect.bottom <= 0 || rect.top >= window.innerHeight)) continue;
    rects.set(el, rect);
  }
  return rects;
}

/**
 * FLIP step two: call after the DOM has updated and before paint (`useLayoutEffect`). Rows
 * slide from their captured position to the new one; a row still moving continues from there.
 */
export function playFlip(
  before: Map<HTMLElement, DOMRect>,
  options?: { duration?: number; easing?: string },
): void {
  if (before.size === 0 || prefersReducedMotion()) return;
  const rows = [...before].filter(([el]) => el.isConnected && canAnimate(el));

  // Cancel, then read, then write: one layout pass however many rows move.
  for (const [el] of rows) {
    runningFlips.get(el)?.cancel();
    runningFlips.delete(el);
  }
  const moves = rows
    .map(([el, old]) => ({ el, dy: old.top - el.getBoundingClientRect().top }))
    .filter(({ dy }) => Math.abs(dy) >= FLIP_MIN_SHIFT_PX);

  for (const { el, dy } of moves) {
    const animation = el.animate(
      [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
      {
        duration: options?.duration ?? FLIP_DURATION_MS,
        easing: options?.easing ?? FLIP_EASING,
      },
    );
    runningFlips.set(el, animation);
    animation.onfinish = () => {
      if (runningFlips.get(el) === animation) runningFlips.delete(el);
    };
  }
}
