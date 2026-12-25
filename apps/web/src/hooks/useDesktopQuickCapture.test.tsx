// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listenMock = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

const { DESKTOP_QUICK_CAPTURE_EVENT, listenDesktopQuickCapture, useDesktopQuickCapture } =
  await import("./useDesktopQuickCapture");

function Harness({ onOpen }: { onOpen: () => void }) {
  useDesktopQuickCapture(onOpen);
  return null;
}

describe("useDesktopQuickCapture", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("is a complete no-op outside the Tauri runtime", async () => {
    vi.stubGlobal("window", {});
    const handler = vi.fn();
    const stop = await listenDesktopQuickCapture(handler);
    expect(stop()).toBeUndefined();
    expect(listenMock).not.toHaveBeenCalled();

    render(<Harness onOpen={handler} />);
    expect(listenMock).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("subscribes in Tauri, invokes the latest callback, and unlistens on unmount", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    const unlisten = vi.fn();
    listenMock.mockResolvedValue(unlisten);

    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = render(<Harness onOpen={first} />);

    await act(async () => {
      await Promise.resolve();
    });
    expect(listenMock).toHaveBeenCalledExactlyOnceWith(
      DESKTOP_QUICK_CAPTURE_EVENT,
      expect.any(Function),
    );

    const emit = listenMock.mock.calls[0][1] as () => void;
    rerender(<Harness onOpen={second} />);
    act(() => emit());

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();

    unmount();
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("unlistens immediately if unmounted before the listener resolves", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    const unlisten = vi.fn();
    let resolveListen: ((fn: () => void) => void) | undefined;
    listenMock.mockReturnValue(
      new Promise<() => void>((resolve) => {
        resolveListen = resolve;
      }),
    );

    const onOpen = vi.fn();
    const { unmount } = render(<Harness onOpen={onOpen} />);
    unmount();

    await act(async () => {
      resolveListen?.(unlisten);
      await Promise.resolve();
    });
    expect(unlisten).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("swallows subscription errors and resolves to a no-op cleanup", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    listenMock.mockRejectedValue(new Error("event.listen denied"));

    const stop = await listenDesktopQuickCapture(vi.fn());
    expect(stop()).toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
