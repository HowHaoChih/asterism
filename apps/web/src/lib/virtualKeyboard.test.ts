// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installVirtualKeyboardWatcher,
  isKeyboardOpen,
  type ViewportSample,
} from "./virtualKeyboard";

const PHONE: ViewportSample = {
  layoutHeight: 844,
  baselineHeight: 844,
  visualHeight: 844,
  scale: 1,
  editableFocused: true,
  coarsePointer: true,
  wasOpen: false,
};

describe("isKeyboardOpen", () => {
  it("sees a keyboard over the layout (iOS, current Android)", () => {
    expect(isKeyboardOpen({ ...PHONE, visualHeight: 500 })).toBe(true);
  });

  it("sees a keyboard that shrinks the layout itself (older Android, Firefox)", () => {
    expect(isKeyboardOpen({ ...PHONE, layoutHeight: 500, visualHeight: 500 })).toBe(true);
  });

  it("ignores sliding browser bars, pinch zoom and a shorter desktop window", () => {
    expect(isKeyboardOpen({ ...PHONE, visualHeight: 760 })).toBe(false);
    expect(isKeyboardOpen({ ...PHONE, visualHeight: 422, scale: 2 })).toBe(false);
    expect(
      isKeyboardOpen({ ...PHONE, layoutHeight: 500, visualHeight: 500, coarsePointer: false }),
    ).toBe(false);
  });

  it("needs a field to open, and stays open while a tap on a button has taken the focus", () => {
    const shrunk = { ...PHONE, visualHeight: 500, editableFocused: false };
    expect(isKeyboardOpen(shrunk)).toBe(false);
    expect(isKeyboardOpen({ ...shrunk, wasOpen: true })).toBe(true);
    expect(isKeyboardOpen({ ...shrunk, wasOpen: true, visualHeight: 844 })).toBe(false);
  });
});

describe("installVirtualKeyboardWatcher", () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  const root = document.documentElement;
  let uninstall: () => void = () => {};

  const resize = (height: number) => {
    viewport.height = height;
    viewport.dispatchEvent(new Event("resize"));
  };

  beforeEach(() => {
    viewport.height = 800;
    vi.stubGlobal("innerHeight", 800);
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    document.body.innerHTML = '<input id="field"><input type="checkbox" id="box">';
  });

  afterEach(() => {
    uninstall();
    vi.unstubAllGlobals();
  });

  it("marks the page while the keyboard is up and cleans up after it", () => {
    uninstall = installVirtualKeyboardWatcher(window);
    document.getElementById("field")!.focus();
    resize(460);
    expect(root.dataset.keyboard).toBe("open");
    expect(root.style.getPropertyValue("--vv-height")).toBe("460px");
    expect(root.style.getPropertyValue("--keyboard-inset")).toBe("340px");
    resize(800);
    expect(root.dataset.keyboard).toBeUndefined();
    expect(root.style.getPropertyValue("--vv-height")).toBe("");
  });

  it("stays quiet for a control that brings up no keyboard", () => {
    uninstall = installVirtualKeyboardWatcher(window);
    document.getElementById("box")!.focus();
    resize(460);
    expect(root.dataset.keyboard).toBeUndefined();
  });

  it("does nothing without visualViewport", () => {
    Object.defineProperty(window, "visualViewport", { configurable: true, value: null });
    expect(() => installVirtualKeyboardWatcher(window)()).not.toThrow();
  });
});
