// @vitest-environment happy-dom
/** The Starter Packs browser and its two entry points. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { paletteActions, searchCommandPalette } from "../src/components/CommandPalette";
import { StarterPacksHost } from "../src/components/StarterPacksHost";
import { setColdStartBridge, type ColdStartBridge } from "../src/store/coldStartBridge";
import { applyStarterPackState } from "../src/store/stateTransitions";
import { getStarterPack, STARTER_PACKS } from "../src/store/starterPacks";
import { PeopleView, type PeopleViewProps } from "../src/views/PeopleView";
import { usePeopleViewSlice } from "../src/views/viewSlices";

const PACK = "systems-local-first";
const noop = () => undefined;

function liveState(patch: Partial<AsterismState["config"]> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: {
      ...base.config,
      mode: "live",
      me: "me",
      tastemakers: [{ login: "mitchellh", note: "mine", weight: 2.5 }],
      excludedPeople: { dtolnay: "no" },
      ...patch,
    },
  };
}

function bridge() {
  const applyStarterPack = vi.fn(() => true);
  setColdStartBridge({ applyStarterPack } as unknown as ColdStartBridge);
  return applyStarterPack;
}

afterEach(() => {
  cleanup();
  setColdStartBridge(null);
});

describe("StarterPacksHost", () => {
  const size = getStarterPack(PACK)!.authors.length;

  it("shows what every pack would add and who it would leave alone", () => {
    render(<StarterPacksHost locale="en" state={liveState()} onClose={noop} />);
    expect(screen.getAllByTestId(/^starter-pack-[a-z-]+-diff$/)).toHaveLength(STARTER_PACKS.length);
    expect(screen.getByTestId(`starter-pack-${PACK}-diff`).textContent).toBe(
      `New: ${size - 2}Already tracked or excluded: 2`,
    );
    fireEvent.click(screen.getByTestId(`starter-pack-${PACK}-preview`));
    const roster = screen.getByTestId(`starter-pack-${PACK}-roster`);
    const status = (login: string) =>
      within(roster).getByText(`@${login}`).closest("li")!.getAttribute("data-status");
    expect([status("mitchellh"), status("dtolnay"), status("BurntSushi")]).toEqual([
      "tracked",
      "excluded",
      "new",
    ]);
  });

  it("applies through the store without asking for a GitHub follow", () => {
    const apply = bridge();
    render(<StarterPacksHost locale="en" state={liveState()} onClose={noop} />);
    fireEvent.click(screen.getByTestId(`starter-pack-${PACK}-apply`));
    expect(apply.mock.calls).toEqual([[PACK]]);
  });

  it("marks a pack as covered once the list holds it, and does not apply it again", () => {
    const apply = bridge();
    const state = liveState();
    const next = applyStarterPackState(state, getStarterPack(PACK)!, "en");
    expect(next.config.tastemakers[0]).toEqual(state.config.tastemakers[0]);
    render(<StarterPacksHost locale="en" state={next} onClose={noop} />);
    const button = screen.getByTestId(`starter-pack-${PACK}-apply`);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toBe("All covered");
    fireEvent.click(button);
    expect(apply).not.toHaveBeenCalled();
  });

  it("counts everybody as new in the demo, and says what applying does", () => {
    render(<StarterPacksHost locale="en" state={createDemoState()} onClose={noop} />);
    expect(screen.getByTestId(`starter-pack-${PACK}-diff`).textContent).toBe(
      `New: ${size}Already tracked or excluded: 0`,
    );
    expect(screen.getByRole("dialog").textContent).toContain("replaces the demo tracking list");
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(<StarterPacksHost locale="en" state={liveState()} onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Starter Packs entry points", () => {
  function People({ state, ...props }: { state: AsterismState } & Partial<PeopleViewProps>) {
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
        {...props}
      />
    );
  }

  it("stays in the People header once there is a list", () => {
    const open = vi.fn();
    render(<People state={liveState()} onOpenStarterPacks={open} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse Starter Packs" }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("leaves the header to the cold-start card while that lists the packs", () => {
    render(<People state={liveState({ tastemakers: [] })} onOpenStarterPacks={noop} />);
    expect(screen.queryByTestId("open-starter-packs")).toBeNull();
    expect(screen.getByTestId("coldstart-card")).toBeTruthy();
  });

  it.each([...SUPPORTED_LOCALES])("is found by the command palette in %s", (locale) => {
    const actions = paletteActions(locale);
    const label = actions.find((action) => action.id === "starter-packs")!.label;
    for (const query of [label, "starter packs"]) {
      const found = searchCommandPalette(query, {
        actions,
        repos: {},
        events: [],
        decisions: {},
        tastemakers: [],
        me: "",
      });
      expect(found.actions.map((action) => action.id)).toContain("starter-packs");
    }
  });
});
