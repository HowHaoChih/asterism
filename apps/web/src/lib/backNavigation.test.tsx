// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBackLayer } from "../hooks/useBackNavigation";
import { useDialogFocus } from "../hooks/useDialogFocus";
import {
  BACK_STATE_KEY,
  backLayerCount,
  connectBackHistory,
  dispatchBackNavigation,
  holdBackHistory,
  registerBackLayer,
} from "./backNavigation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Session history as a browser keeps it: traversal reports back later, through `popstate`. */
function fakeWindow(initialState: unknown = null) {
  const entries: unknown[] = [initialState];
  let index = 0;
  const listeners = new Set<(event: PopStateEvent) => void>();
  const history = {
    get state() {
      return entries[index];
    },
    pushState: vi.fn((state: unknown) => {
      entries.splice(index + 1, entries.length, state);
      index += 1;
    }),
    replaceState: vi.fn((state: unknown) => {
      entries[index] = state;
    }),
    go: vi.fn((delta: number) => {
      setTimeout(() => {
        const next = index + delta;
        if (next < 0 || next >= entries.length) return;
        index = next;
        listeners.forEach((listener) => listener({ state: entries[index] } as PopStateEvent));
      }, 5);
    }),
  };
  const win = {
    history,
    addEventListener: (_type: string, listener: (event: PopStateEvent) => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: PopStateEvent) => void) =>
      listeners.delete(listener),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
    clearTimeout: (id: number) => clearTimeout(id),
  } as unknown as Window;
  return {
    win,
    history,
    depth: () => index,
    back: () => history.go(-1),
    forward: () => history.go(1),
  };
}

const cleanups: Array<() => void> = [];

function layer(log: string[], name: string, tier?: "view" | "overlay") {
  const close = registerBackLayer(() => {
    log.push(name);
    close();
  }, tier);
  cleanups.push(close);
  return close;
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(200);

describe("back stack order", () => {
  it("closes the newest overlay first and the view last, then reports nothing left", () => {
    const log: string[] = [];
    layer(log, "drawer");
    // Registered after the drawer, and still below it.
    layer(log, "view", "view");
    layer(log, "dialog");
    expect(dispatchBackNavigation()).toBe(true);
    expect(dispatchBackNavigation()).toBe(true);
    expect(dispatchBackNavigation()).toBe(true);
    expect(dispatchBackNavigation()).toBe(false);
    expect(log).toEqual(["dialog", "drawer", "view"]);
  });
});

describe("history markers", () => {
  it("keeps one marker per layer and takes them back when the UI closes layers", async () => {
    const browser = fakeWindow();
    cleanups.push(connectBackHistory(browser.win));
    const log: string[] = [];
    const closeDrawer = layer(log, "drawer");
    const closeDialog = layer(log, "dialog");
    await settle();
    expect(browser.depth()).toBe(2);
    expect(browser.history.state).toEqual({ [BACK_STATE_KEY]: 2 });

    closeDialog();
    await settle();
    expect(browser.depth()).toBe(1);
    closeDrawer();
    await settle();
    expect(browser.depth()).toBe(0);
    expect(log).toEqual([]);
  });

  it("costs no history traffic when one dialog replaces another", async () => {
    const browser = fakeWindow();
    cleanups.push(connectBackHistory(browser.win));
    const log: string[] = [];
    const closePalette = layer(log, "palette");
    await settle();
    browser.history.pushState.mockClear();
    closePalette();
    layer(log, "capture");
    await settle();
    expect(browser.history.pushState).not.toHaveBeenCalled();
    expect(browser.history.go).not.toHaveBeenCalled();
  });

  it("leaves history alone once a reload is on its way", async () => {
    const browser = fakeWindow();
    cleanups.push(connectBackHistory(browser.win));
    const close = layer([], "restore dialog");
    await settle();
    holdBackHistory();
    close();
    await settle();
    expect(browser.history.go).not.toHaveBeenCalled();
  });

  it("closes one layer per back press", async () => {
    const browser = fakeWindow();
    cleanups.push(connectBackHistory(browser.win));
    const log: string[] = [];
    layer(log, "view", "view");
    layer(log, "drawer");
    layer(log, "dialog");
    await settle();
    for (const expected of [["dialog"], ["dialog", "drawer"], ["dialog", "drawer", "view"]]) {
      browser.back();
      await settle();
      expect(log).toEqual(expected);
      expect(browser.depth()).toBe(backLayerCount());
    }
  });

  it("restores the marker of a layer that stayed open", async () => {
    const browser = fakeWindow();
    cleanups.push(connectBackHistory(browser.win));
    const onBack = vi.fn();
    cleanups.push(registerBackLayer(onBack));
    await settle();
    browser.back();
    await settle();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(browser.depth()).toBe(1);
  });

  it("steps back again when forward would reopen a closed layer", async () => {
    const browser = fakeWindow();
    cleanups.push(connectBackHistory(browser.win));
    const log: string[] = [];
    layer(log, "dialog");
    await settle();
    browser.back();
    await settle();
    browser.forward();
    await settle();
    expect(browser.depth()).toBe(0);
    expect(log).toEqual(["dialog"]);
  });

  it("treats the entry a reload left behind as the base", async () => {
    const browser = fakeWindow({ [BACK_STATE_KEY]: 2 });
    cleanups.push(connectBackHistory(browser.win));
    await settle();
    expect(browser.history.state).toEqual({ [BACK_STATE_KEY]: 0 });
    expect(browser.history.go).not.toHaveBeenCalled();
    expect(browser.history.pushState).not.toHaveBeenCalled();
  });

  it("offers a native shell the same entry point, until disconnected", () => {
    const browser = fakeWindow();
    const disconnect = connectBackHistory(browser.win);
    expect(browser.win.asterismDispatchBack).toBe(dispatchBackNavigation);
    disconnect();
    expect(browser.win.asterismDispatchBack).toBeUndefined();
  });
});

describe("dialogs on the back stack", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function Dialog({ onClose }: { onClose: () => void }) {
    const ref = useDialogFocus<HTMLDivElement>(true, { onClose });
    const [note, setNote] = useState(true);
    return (
      <div ref={ref} data-testid="panel">
        {note && (
          <textarea
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setNote(false);
            }}
          />
        )}
      </div>
    );
  }

  function App() {
    const [open, setOpen] = useState(true);
    const [away, setAway] = useState(true);
    useBackLayer(away, () => setAway(false), "view");
    return (
      <>
        <p data-testid="away">{String(away)}</p>
        {open && <Dialog onClose={() => setOpen(false)} />}
      </>
    );
  }

  const panel = () => container.querySelector('[data-testid="panel"]');

  it("goes through what Escape would: the inner field, the dialog, then the view", () => {
    act(() => root.render(<App />));
    container.querySelector("textarea")!.focus();

    act(() => void dispatchBackNavigation());
    expect(container.querySelector("textarea")).toBeNull();
    expect(panel()).not.toBeNull();

    act(() => void dispatchBackNavigation());
    expect(panel()).toBeNull();
    expect(container.querySelector('[data-testid="away"]')!.textContent).toBe("true");

    act(() => void dispatchBackNavigation());
    expect(container.querySelector('[data-testid="away"]')!.textContent).toBe("false");
    expect(backLayerCount()).toBe(0);
  });
});
