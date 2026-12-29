// @vitest-environment happy-dom
/** Unsaved notes of the Library: what keeps them, what removes them, and whose they are. */
import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type AsterismState, type Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "../src/i18n";
import { backLayerCount, dispatchBackNavigation } from "../src/lib/backNavigation";
import { LibraryView, type LibraryViewProps } from "../src/views/LibraryView";
import { clearNoteDrafts } from "../src/views/library/noteDrafts";

const NAMES = ["acme/alpha", "acme/beta"];

function libraryState(me = "me", mode: "live" | "demo" = "live"): AsterismState {
  const base = createDemoState();
  const repos = NAMES.map(
    (fullName): Repo => ({
      fullName,
      description: "",
      language: "Go",
      stars: 1,
      topics: [],
      createdAt: "2020-01-01T00:00:00Z",
      pushedAt: "2026-12-10T00:00:00Z",
      archived: false,
      htmlUrl: `https://github.com/${fullName}`,
    }),
  );
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode, me },
    repos: Object.fromEntries(repos.map((repo) => [repo.fullName, repo])),
    events: [],
    decisions: Object.fromEntries(
      NAMES.map((repo) => [
        repo,
        { repo, decision: "keep", decidedAt: "2026-12-20T00:00:00Z", note: "Saved", tags: ["cli"] },
      ]),
    ),
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [],
    repoUsageStatus: {},
    releaseRadar: undefined,
  };
}

const EMPTY = {};
const noop = () => undefined;
const onUpdateNote = vi.fn();

function view(state = libraryState(), locale: LibraryViewProps["locale"] = "en") {
  return (
    <LibraryView
      slice={{ ...state, me: state.config.me, getConfig: () => state.config }}
      locale={locale}
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={noop}
      onUpdateNote={onUpdateNote}
      onOpenDrawer={noop}
    />
  );
}

const row = (name = NAMES[0]) => document.querySelector<HTMLElement>(`li[data-repo="${name}"]`)!;
const field = (name?: string) => row(name).querySelector<HTMLInputElement>("form input")!;
const edit = (name?: string) =>
  fireEvent.click(row(name).querySelector(".library-note-button")!);
const type = (value: string, name?: string) =>
  fireEvent.change(field(name), { target: { value } });
const press = (label: string, name?: string) =>
  fireEvent.click(within(row(name)).getByRole("button", { name: label }));
const back = () => act(() => void dispatchBackNavigation());

afterEach(() => {
  cleanup();
  clearNoteDrafts();
  onUpdateNote.mockClear();
});

describe("Library note drafts", () => {
  it("leaves the editor with back, returns the focus and keeps the saved note", () => {
    render(view());
    edit();
    type("Draft");
    expect(backLayerCount()).toBe(1);
    back();
    expect(field()).toBeNull();
    expect(backLayerCount()).toBe(0);
    expect(row().querySelector(".library-row-menu button")).toBe(document.activeElement);
    expect(row().querySelector(".library-row-note")!.textContent).toBe("Saved");
    expect(onUpdateNote).not.toHaveBeenCalled();
    edit();
    expect(field().value).toBe("Draft");
  });

  it("keeps text and tags of each repository apart while the view is away", () => {
    const first = render(view());
    edit(NAMES[0]);
    type("Draft A");
    const tags = within(row()).getByRole("textbox", { name: /tag/i });
    fireEvent.change(tags, { target: { value: "new half" } });
    edit(NAMES[1]);
    type("Draft B", NAMES[1]);
    first.unmount();

    render(view());
    edit(NAMES[0]);
    edit(NAMES[1]);
    expect(field(NAMES[0]).value).toBe("Draft A");
    expect(field(NAMES[1]).value).toBe("Draft B");
    press("Save note");
    expect(onUpdateNote.mock.calls).toEqual([[NAMES[0], "Draft A", ["cli", "new", "half"]]]);
    edit(NAMES[0]);
    expect(field(NAMES[0]).value).toBe("Saved");
    expect(field(NAMES[1]).value).toBe("Draft B");
  });

  it.each(SUPPORTED_LOCALES)("drops the draft with Cancel (%s)", (locale) => {
    render(view(undefined, locale));
    edit();
    type("Draft");
    press(createTranslator(locale)("library.cancel"));
    edit();
    expect(field().value).toBe("Saved");
    expect(onUpdateNote).not.toHaveBeenCalled();
  });

  it("closes with Escape and keeps the draft, but leaves Escape to an input method", () => {
    render(view());
    edit();
    type("ㄅ");
    const composing = createEvent.keyDown(field(), { key: "Escape" });
    Object.defineProperty(composing, "isComposing", { value: true });
    fireEvent(field(), composing);
    expect(field()).not.toBeNull();
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(field()).toBeNull();
    edit();
    expect(field().value).toBe("ㄅ");
  });

  it("does not keep what was typed and taken back, nor hide a newer saved note", () => {
    const first = render(view());
    edit();
    type("Draft");
    type("Saved");
    first.unmount();
    const state = libraryState();
    state.decisions[NAMES[0]] = { ...state.decisions[NAMES[0]], note: "Newer" };
    render(view(state));
    edit();
    expect(field().value).toBe("Newer");
  });

  it.each([
    ["account", libraryState("someone-else")],
    ["mode", libraryState("me", "demo")],
  ])("never shows a draft to another %s", (_, other) => {
    const shown = render(view());
    edit();
    type("Private");
    // With the editor open, and after it was closed.
    shown.rerender(view(other));
    expect(field()).toBeNull();
    edit();
    expect(field().value).toBe("Saved");
    shown.rerender(view());
    edit();
    expect(field().value).toBe("Saved");
    expect(screen.queryByDisplayValue("Private")).toBeNull();
  });
});
