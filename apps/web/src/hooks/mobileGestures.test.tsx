// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DecisionKind } from "@asterism/core";
import { usePullToRefresh } from "./usePullToRefresh";
import { useSwipeTriage } from "./useSwipeTriage";

afterEach(cleanup);

describe("touch triage", () => {
  function Row({ decide }: { decide: (kind: DecisionKind) => void }) {
    const swipe = useSwipeTriage(decide);
    return <li {...swipe.handlers} data-testid="row">{swipe.offset}</li>;
  }

  it("locks horizontally, commits in both directions on release, and resets on cancel", () => {
    const decide = vi.fn();
    render(<Row decide={decide} />);
    const row = screen.getByTestId("row");
    row.setPointerCapture = vi.fn();
    const point = (clientX: number, clientY = 0, pointerType = "touch") =>
      ({ pointerType, pointerId: 1, isPrimary: true, clientX, clientY });

    fireEvent.pointerDown(row, point(0, 0, "mouse"));
    fireEvent.pointerMove(row, point(100, 0, "mouse"));
    fireEvent.pointerUp(row, point(100, 0, "mouse"));
    fireEvent.pointerDown(row, point(0));
    fireEvent.pointerMove(row, point(8, 24));
    fireEvent.pointerUp(row, point(100));
    expect(decide).not.toHaveBeenCalled();

    fireEvent.pointerDown(row, point(0));
    fireEvent.pointerMove(row, point(60));
    expect(row.textContent).toBe("60");
    fireEvent.pointerUp(row, point(60));
    expect(decide).not.toHaveBeenCalled();

    fireEvent.pointerDown(row, point(0));
    fireEvent.pointerMove(row, point(95));
    expect(decide).not.toHaveBeenCalled();
    fireEvent.pointerCancel(row, point(95));
    expect(row.textContent).toBe("0");
    expect(decide).not.toHaveBeenCalled();

    for (const target of [95, -95]) {
      fireEvent.pointerDown(row, point(0));
      fireEvent.pointerMove(row, point(target));
      fireEvent.pointerUp(row, point(target));
    }
    expect(decide.mock.calls).toEqual([["keep"], ["skip"]]);
  });
});

describe("pull to refresh", () => {
  function Explore({ refresh, blocked = false }: { refresh: () => Promise<void>; blocked?: boolean }) {
    const root = useRef<HTMLDivElement>(null);
    const pull = usePullToRefresh(root, blocked, refresh);
    return (
      <main data-testid="scroller">
        <div ref={root}>{pull.refreshing ? "syncing" : pull.ready ? "release" : pull.distance}</div>
      </main>
    );
  }

  function touch(scroller: HTMLElement, type: "start" | "move" | "end" | "cancel", x: number, y: number) {
    const point = { identifier: 1, clientX: x, clientY: y };
    const event = new Event(`touch${type}`, { bubbles: true, cancelable: true });
    Object.assign(event, { touches: type === "end" ? [] : [point], changedTouches: [point] });
    return fireEvent(scroller, event);
  }

  it("only refreshes a committed downward touch at the top and serializes refreshes", async () => {
    let settle!: () => void;
    const refresh = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const { rerender } = render(<Explore refresh={refresh} />);
    const scroller = screen.getByTestId("scroller");
    const pull = (x: number, y: number) => {
      touch(scroller, "start", 0, 0);
      touch(scroller, "move", x, y);
      touch(scroller, "end", x, y);
    };
    pull(25, 26);
    pull(0, 40);
    scroller.scrollTop = 12;
    pull(0, 100);
    scroller.scrollTop = 0;
    rerender(<Explore refresh={refresh} blocked />);
    pull(0, 100);
    rerender(<Explore refresh={refresh} />);
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    pull(0, 100);
    dialog.remove();
    expect(refresh).not.toHaveBeenCalled();

    touch(scroller, "start", 0, 0);
    expect(touch(scroller, "move", 0, 90)).toBe(false);
    expect(scroller.textContent).toBe("release");
    touch(scroller, "cancel", 0, 90);
    expect(scroller.textContent).toBe("0");
    pull(0, 90);
    expect(scroller.textContent).toBe("syncing");
    pull(0, 90);
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => settle());
    expect(scroller.textContent).toBe("0");
  });
});
