/**
 * One ordered "back" stack for the whole UI, so the browser's back button (and later a native
 * Android back key) closes what is on top instead of leaving the app.
 *
 * Order: the newest overlay first (dialogs and the triage drawer, in opening order), then the
 * current view goes back to the home view. Dialogs join through `useDialogFocus`.
 *
 * History: while a browser window is connected, there is one marker entry per open layer. The
 * markers carry no URL, so the address never changes. Closing a layer in the UI steps back
 * over its marker again, so no dead entries pile up.
 */

/** `view` layers always lie below every `overlay` layer, whenever they were registered. */
export type BackLayerTier = "view" | "overlay";

interface BackLayer {
  tier: BackLayerTier;
  onBack: () => void;
}

/** Key of the marker depth inside `history.state`. */
export const BACK_STATE_KEY = "asterismBack";

/** After a back press the UI gets this long to close the layer before its marker is restored. */
const SETTLE_MS = 60;
/** A traversal that never reports back (no `popstate`) is given up after this long. */
const TRAVERSAL_TIMEOUT_MS = 1000;

const layers: BackLayer[] = [];
const listeners = new Set<() => void>();
let held = false;

/**
 * Call right before the app loads the page again. A dialog that closes on the way out would
 * otherwise step back in history, and that traversal cancels the pending reload.
 */
export function holdBackHistory(): void {
  held = true;
}

function changed(): void {
  listeners.forEach((listener) => listener());
}

export function registerBackLayer(onBack: () => void, tier: BackLayerTier = "overlay"): () => void {
  const layer: BackLayer = { tier, onBack };
  layers.push(layer);
  changed();
  return () => {
    const at = layers.indexOf(layer);
    if (at < 0) return;
    layers.splice(at, 1);
    changed();
  };
}

export function backLayerCount(): number {
  return layers.length;
}

/**
 * Closes the topmost layer. Returns false when there is nothing left to close, so the caller
 * (a native back key) can fall through to leaving the app.
 */
export function dispatchBackNavigation(): boolean {
  const top =
    [...layers].reverse().find((layer) => layer.tier === "overlay") ?? layers[layers.length - 1];
  if (!top) return false;
  top.onBack();
  return true;
}

function markerDepth(state: unknown): number {
  const value = (state as Record<string, unknown> | null | undefined)?.[BACK_STATE_KEY];
  return typeof value === "number" && value > 0 ? value : 0;
}

declare global {
  interface Window {
    /** For a native shell, which can only reach the page through script evaluation. */
    asterismDispatchBack?: () => boolean;
  }
}

/** Keeps the browser history in step with the layer stack. Returns the disconnect function. */
export function connectBackHistory(win: Window): () => void {
  const { history } = win;
  /** Markers between the current history entry and the app's own entry. */
  let depth = 0;
  let traversing = false;
  let timer: number | undefined;
  let queued = false;
  let connected = true;
  held = false;

  // A reload keeps `history.state`; nothing is open yet, so the current entry is the base.
  if (markerDepth(history.state) > 0) {
    history.replaceState({ ...history.state, [BACK_STATE_KEY]: 0 }, "");
  }

  const schedule = (delay = 0) => {
    win.clearTimeout(timer);
    timer = win.setTimeout(sync, delay);
  };

  function sync(): void {
    if (held || traversing) return;
    const target = layers.length;
    while (depth < target) {
      depth += 1;
      history.pushState({ ...history.state, [BACK_STATE_KEY]: depth }, "");
    }
    if (depth > target) {
      traversing = true;
      win.clearTimeout(timer);
      history.go(target - depth);
      timer = win.setTimeout(() => {
        traversing = false;
        depth = markerDepth(history.state);
      }, TRAVERSAL_TIMEOUT_MS);
    }
  }

  const onPopState = (event: PopStateEvent) => {
    const next = markerDepth(event.state);
    const userWentBack = !traversing && next < depth;
    traversing = false;
    depth = next;
    if (userWentBack) dispatchBackNavigation();
    // Also undoes the browser's "forward": a closed layer cannot be reopened from history.
    schedule(userWentBack ? SETTLE_MS : 0);
  };

  // Deferred to the end of the task, so that one dialog replacing another costs no history traffic.
  // No later than that: a traversal still under way would cancel a reload that follows.
  const onChange = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (connected) sync();
    });
  };

  listeners.add(onChange);
  win.addEventListener("popstate", onPopState);
  win.asterismDispatchBack = dispatchBackNavigation;
  schedule();

  return () => {
    connected = false;
    win.clearTimeout(timer);
    listeners.delete(onChange);
    win.removeEventListener("popstate", onPopState);
    delete win.asterismDispatchBack;
  };
}
