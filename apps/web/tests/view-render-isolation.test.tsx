// @vitest-environment happy-dom
/**
 * view re-render isolation.
 *
 * The Library and People views receive a narrow slice of the store state instead of the
 * whole AsterismState. These tests prove that an unrelated store write (a toast, a sync
 * progress tick) does not re-render them, while a change inside their own slice does.
 *
 * Render counting: the React Profiler onRender callback still fires for a commit that
 * bailed out of a memoized subtree, so the Profiler commit count cannot be used as a
 * render count. Instead the memoized component inner type is instrumented: a memo
 * bailout never invokes it, so the counter only moves when the view really re-renders.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { createElement, useState } from "react";
import type { AsterismState, Affinity, TriageBrief } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { LibraryView } from "../src/views/LibraryView";
import { PeopleView } from "../src/views/PeopleView";
import { useLibraryViewSlice, usePeopleViewSlice } from "../src/views/viewSlices";

/** Counts how often a memoized component actually re-renders. */
function trackRenders(component: unknown): { count: () => number; restore: () => void } {
  const memo = component as { type: (props: never) => unknown };
  const original = memo.type;
  let renders = 0;
  memo.type = ((props: never) => {
    renders += 1;
    // Render the original component as a child element so its hooks keep working.
    return createElement(original as never, props);
  }) as (props: never) => unknown;
  return {
    count: () => renders,
    restore: () => {
      memo.type = original;
    },
  };
}

afterEach(() => {
  cleanup();
});

const noop = () => undefined;
/** Stable callbacks, like App's useStableCallback wrappers. */
const stableAddTastemaker = () => true;
const activeSummaries: Record<string, string> = {};
const activeBriefs: Record<string, TriageBrief> = {};
const affinities: Affinity[] = [];

function baseState(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    config: { ...base.config, mode: "live", me: "me" },
  };
}

/**
 * Mirrors how App wires the views: the whole state is passed in, the views only get the
 * slices derived from it, and an "unrelated" store write replaces the state object.
 */
function Harness({ initial }: { initial: AsterismState }) {
  const [state, setState] = useState<AsterismState>(initial);
  const librarySlice = useLibraryViewSlice(state);
  const peopleSlice = usePeopleViewSlice(state);

  return (
    <div>
      <button
        type="button"
        onClick={() =>
          setState((prev) => ({
            ...prev,
            config: { ...prev.config, lastSyncedAt: new Date().toISOString() },
          }))
        }
      >
        unrelated-write
      </button>
      <button
        type="button"
        onClick={() =>
          setState((prev) => ({
            ...prev,
            summaries: { ...prev.summaries },
          }))
        }
      >
        library-write
      </button>
      <button
        type="button"
        onClick={() =>
          setState((prev) => ({
            ...prev,
            config: {
              ...prev.config,
              tastemakers: [
                ...prev.config.tastemakers,
                { login: "someone", note: "", weight: 1 },
              ],
            },
          }))
        }
      >
        people-write
      </button>
      <LibraryView
        slice={librarySlice}
        locale="zh-TW"
        activeSummaries={activeSummaries}
        activeBriefs={activeBriefs}
        onUndoDecision={noop}
        onUpdateNote={noop}
        onOpenDrawer={noop}
      />
      <PeopleView
        slice={peopleSlice}
        locale="zh-TW"
        affinities={affinities}
        reflecting={false}
        onAddTastemaker={stableAddTastemaker}
        onRemoveTastemaker={noop}
        onUpdateWeight={noop}
        onDismissSuggestion={noop}
        onRestoreExcluded={noop}
        onRefreshTasteMemory={noop}
        onTogglePreference={noop}
        onAddPreference={noop}
        onRemovePreference={noop}
      />
    </div>
  );
}

describe("view re-render isolation", () => {
  it("keeps the Library slice on a settings write while exports still read the new settings", () => {
    const initial = baseState();
    const { result, rerender } = renderHook(({ state }) => useLibraryViewSlice(state), {
      initialProps: { state: initial },
    });
    const before = result.current;
    const config = { ...initial.config, lastSyncedAt: "2026-12-01T00:00:00Z", tastemakers: [] };
    rerender({ state: { ...initial, config } });
    expect(result.current).toBe(before);
    expect(result.current.getConfig?.()).toBe(config);

    rerender({ state: { ...initial, config, starCollections: [] } });
    expect(result.current).not.toBe(before);
  });

  it("does not re-render Library or People on an unrelated store write", () => {
    const library = trackRenders(LibraryView);
    const people = trackRenders(PeopleView);
    try {
      const { getByText } = render(<Harness initial={baseState()} />);
      expect(library.count()).toBe(1);
      expect(people.count()).toBe(1);

      act(() => {
        getByText("unrelated-write").click();
      });

      expect(library.count()).toBe(1);
      expect(people.count()).toBe(1);
    } finally {
      library.restore();
      people.restore();
    }
  });

  it("re-renders Library when its own slice changes", () => {
    const library = trackRenders(LibraryView);
    const people = trackRenders(PeopleView);
    try {
      const { getByText } = render(<Harness initial={baseState()} />);
      const peopleBefore = people.count();

      act(() => {
        getByText("library-write").click();
      });

      expect(library.count()).toBe(2);
      expect(people.count()).toBe(peopleBefore);
    } finally {
      library.restore();
      people.restore();
    }
  });

  it("re-renders People when its own slice changes", () => {
    const library = trackRenders(LibraryView);
    const people = trackRenders(PeopleView);
    try {
      const { getByText } = render(<Harness initial={baseState()} />);
      const libraryBefore = library.count();

      act(() => {
        getByText("people-write").click();
      });

      expect(people.count()).toBe(2);
      expect(library.count()).toBe(libraryBefore);
    } finally {
      library.restore();
      people.restore();
    }
  });
});
