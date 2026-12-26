// @vitest-environment happy-dom
/** The shared tab strip: arrow keys, the single Tab stop and the link to the panel. */
import { useState } from "react";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TabList, tabPanelProps } from "../src/components/TabList";
import { ExploreHeader } from "../src/views/explore/ExploreHeader";
import type { ExploreSubTab } from "../src/views/explore/types";
import { LibraryView } from "../src/views/LibraryView";
import { PeopleView } from "../src/views/PeopleView";
import { useLibraryViewSlice, usePeopleViewSlice } from "../src/views/viewSlices";

afterEach(cleanup);

const noop = () => undefined;
const tabs = () => screen.getAllByRole("tab");
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement!, { key, ...init });

/** Exactly one tab is selected, and it is the only Tab stop. */
function expectActive(index: number) {
  expect(tabs().map((tab) => tab.getAttribute("aria-selected"))).toEqual(
    tabs().map((_, i) => String(i === index)),
  );
  expect(tabs().map((tab) => tab.tabIndex)).toEqual(tabs().map((_, i) => (i === index ? 0 : -1)));
}

const ITEMS = [
  { id: "a", label: "Alpha", badge: 3 },
  { id: "b", label: "Beta" },
  { id: "c", label: "Gamma" },
] as const;

function Harness({ onSelect, prefix }: { onSelect?: (id: string) => void; prefix?: string }) {
  const [active, setActive] = useState<"a" | "b" | "c">("a");
  return (
    <>
      <TabList
        ariaLabel="Letters"
        items={ITEMS}
        activeId={active}
        panelIdPrefix={prefix}
        onSelect={(id) => {
          onSelect?.(id);
          setActive(id);
        }}
      />
      <div {...(prefix ? tabPanelProps(prefix, active) : {})}>panel {active}</div>
    </>
  );
}

describe("TabList", () => {
  it("moves selection and focus with the arrows, wrapping at both ends", () => {
    render(<Harness />);
    tabs()[0].focus();
    for (const [key, index] of [
      ["ArrowRight", 1],
      ["ArrowRight", 2],
      ["ArrowRight", 0],
      ["ArrowLeft", 2],
      ["ArrowLeft", 1],
    ] as const) {
      press(key);
      expectActive(index);
      expect(document.activeElement).toBe(tabs()[index]);
    }
  });

  it("jumps with Home and End, and does not select the active tab again", () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    tabs()[0].focus();
    press("End");
    expectActive(2);
    press("End");
    press("Home");
    expectActive(0);
    expect(document.activeElement).toBe(tabs()[0]);
    expect(onSelect.mock.calls).toEqual([["c"], ["a"]]);
  });

  it("consumes only its own keys, and leaves browser shortcuts alone", () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    const send = (init: KeyboardEventInit) => {
      const event = createEvent.keyDown(tabs()[0], init);
      fireEvent(tabs()[0], event);
      return event.defaultPrevented;
    };
    expect(send({ key: "ArrowLeft", altKey: true })).toBe(false);
    expect(send({ key: "ArrowDown" })).toBe(false);
    expect(send({ key: "j" })).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    expect(send({ key: "ArrowRight" })).toBe(true);
  });

  it("connects every tab with its panel", () => {
    render(<Harness prefix="demo" />);
    expect(screen.getByRole("tablist", { name: "Letters" })).toBeTruthy();
    const ids = tabs().map((tab) => tab.getAttribute("aria-controls"));
    expect(new Set(ids).size).toBe(3);
    fireEvent.click(tabs()[1]);
    const panel = screen.getByRole("tabpanel", { name: "Beta" });
    expect(panel.id).toBe(ids[1]);
  });

  it("writes no reference without a panel", () => {
    render(<Harness />);
    expect(tabs().every((tab) => !tab.hasAttribute("aria-controls") && !tab.id)).toBe(true);
  });

  it("keeps the markup the sliding bar and the width reservation rely on", () => {
    render(<Harness />);
    for (const [i, tab] of tabs().entries()) {
      expect(tab.className).toBe("tab-underline");
      expect(tab.parentElement!.getAttribute("role")).toBe("tablist");
      expect(tab.querySelector<HTMLElement>(".no-shift-label")!.dataset.label).toBe(ITEMS[i].label);
    }
  });
});

describe("page headers", () => {
  function expectPanelOfActiveTab() {
    const active = screen.getByRole("tab", { selected: true });
    expect(screen.getByRole("tabpanel").id).toBe(active.getAttribute("aria-controls"));
  }

  it("Explore", () => {
    function Explore() {
      const [subTab, setSubTab] = useState<ExploreSubTab>("consensus");
      return (
        <ExploreHeader
          locale="en"
          subTab={subTab}
          onSelectSubTab={setSubTab}
          tabCounts={{ consensus: 1, gems: 2, forYou: 3, trending: null as never }}
          summaryAction={{
            missingSummaryRepos: [],
            summarizing: { active: false, done: 0, total: 0 },
            llmEnabled: false,
            onSummarizeVisible: noop,
          }}
        />
      );
    }
    render(<Explore />);
    tabs()[0].focus();
    press("ArrowLeft");
    expectActive(3);
  });

  it("Library", () => {
    const state = createDemoState();
    function Library() {
      return (
        <LibraryView
          slice={useLibraryViewSlice(state)}
          locale="en"
          activeSummaries={{}}
          activeBriefs={{}}
          onUndoDecision={noop}
          onUpdateNote={noop}
          onOpenDrawer={noop}
        />
      );
    }
    render(<Library />);
    tabs()[0].focus();
    expectPanelOfActiveTab();
    press("ArrowRight");
    expectActive(1);
    expectPanelOfActiveTab();
  });

  it("People, with distinct landmarks on the taste tab", () => {
    const state = createDemoState();
    function People() {
      return (
        <PeopleView
          slice={usePeopleViewSlice(state)}
          locale="en"
          affinities={[]}
          reflecting={false}
          onAddTastemaker={() => true}
          onRemoveTastemaker={noop}
          onUpdateWeight={noop}
          onDismissSuggestion={noop}
          onRestoreExcluded={noop}
          onRefreshTasteMemory={noop}
          onTogglePreference={noop}
          onAddPreference={noop}
          onRemovePreference={noop}
        />
      );
    }
    render(<People />);
    tabs()[0].focus();
    press("End");
    expectActive(2);
    expectPanelOfActiveTab();
    const names = [...document.querySelectorAll("section, aside")].map((el) => {
      const labelledBy = el.getAttribute("aria-labelledby");
      return labelledBy
        ? labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(" ").trim()
        : el.getAttribute("aria-label");
    });
    expect(names.length).toBeGreaterThanOrEqual(4);
    expect(names.every(Boolean)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });
});
