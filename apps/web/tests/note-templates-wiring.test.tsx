// @vitest-environment happy-dom
/** Note templates: the picker itself, and the note field of the drawer that it fills. */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import {
  applyNoteTemplate,
  listNoteTemplates,
  MAX_TEMPLATED_NOTE_LENGTH,
  renderNoteTemplate,
  SUPPORTED_LOCALES,
  type Decision,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { NOTE_TEMPLATE_STRINGS } from "../src/components/NoteTemplateDialog";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { createTranslator } from "../src/i18n";
import { preloadLazyViews } from "../src/lib/lazyView";
import type { UnifiedStarItem } from "../src/store/starCollections";
import { LibraryRepoCard } from "../src/views/library/LibraryRepoCard";
import { toLibraryEntries } from "../src/views/library/model";

const repo = (fullName: string): Repo => ({
  fullName,
  description: "A tool",
  language: "TypeScript",
  stars: 2000,
  topics: ["cli"],
  createdAt: "2015-01-01T00:00:00Z",
  pushedAt: "2026-12-01T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});
const one = repo("acme/one");
const two = repo("acme/two");
const noop = () => undefined;

type OnUpdateNote = (repo: string, note: string, tags: string[]) => void;

/** The drawer over a store of its own, so a saved note comes back like in the app. */
function Harness({
  notes = {},
  locale = "en",
  onUpdateNote,
  onClose = noop,
}: {
  notes?: Record<string, string>;
  locale?: SupportedLocale;
  onUpdateNote: OnUpdateNote;
  onClose?: () => void;
}) {
  const [current, setCurrent] = useState(one);
  const [saved, setSaved] = useState(notes);
  const decision: Decision = {
    repo: current.fullName,
    decision: "keep",
    decidedAt: "2026-12-16T00:00:00.000Z",
    note: saved[current.fullName],
    tags: ["cli"],
  };
  return (
    <TriageDrawer
      repo={current}
      brief={null}
      starredBy={[]}
      decision={decision}
      loading={false}
      llmEnabled={false}
      locale={locale}
      onClose={onClose}
      onRefresh={noop}
      onDecide={noop}
      onUndo={noop}
      onNavigate={() => setCurrent(current === one ? two : one)}
      onUpdateNote={(name, edit) => {
        const note = edit.note?.to ?? saved[name] ?? "";
        const tags = [...(edit.tags?.to ?? ["cli"])];
        onUpdateNote(name, note, tags);
        setSaved((all) => ({ ...all, [name]: note }));
      }}
    />
  );
}

function setup(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const onUpdateNote = vi.fn<OnUpdateNote>();
  render(<Harness onUpdateNote={onUpdateNote} {...props} />);
  return onUpdateNote;
}
const field = () =>
  within(screen.getByTestId("drawer-notes")).getAllByRole<HTMLTextAreaElement>("textbox")[0];
const open = () => {
  const button = screen.getByTestId("note-template-open");
  button.focus();
  fireEvent.click(button);
  return screen.getByTestId("note-template-dialog");
};
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const pick = (id: string) => click(`note-template-${id}`);

beforeAll(async () => {
  await preloadLazyViews();
});
afterEach(cleanup);

describe("note templates in the drawer", () => {
  it("fills an empty note, moves the caret to the first answer and saves on blur", async () => {
    const onUpdateNote = setup();
    open();
    expect(screen.queryByTestId("note-template-append")).toBeNull();
    pick("trial-plan");
    click("note-template-insert");

    const text = renderNoteTemplate("trial-plan", "en");
    expect(screen.queryByTestId("note-template-dialog")).toBeNull();
    expect(field().value).toBe(text);
    expect(document.activeElement).toBe(field());
    expect(text.slice(0, field().selectionStart)).toBe("## Trial plan\n\n- Goal: ");
    expect(field().selectionEnd).toBe(field().selectionStart);
    // The field stores its text the way it always did.
    expect(onUpdateNote).not.toHaveBeenCalled();
    await act(async () => void fireEvent.blur(field()));
    expect(onUpdateNote.mock.calls).toEqual([["acme/one", text, ["cli"]]]);
  });

  it.each([
    ["append", "end"],
    ["insert", "start"],
  ] as const)("keeps an existing note on %s", async (action, position) => {
    const mine = "My own words.\n  second line ";
    const onUpdateNote = setup({ notes: { "acme/one": mine } });
    open();
    pick("security-license");
    click(`note-template-${action}`);
    const expected = applyNoteTemplate(mine, "security-license", { locale: "en", position }).note;
    expect(field().value).toBe(expected);
    expect(expected).toContain(mine);
    await act(async () => void fireEvent.blur(field()));
    expect(onUpdateNote).toHaveBeenCalledWith("acme/one", expected, ["cli"]);
  });

  it("works with what is typed, not with what was saved last", async () => {
    const onUpdateNote = setup({ notes: { "acme/one": "old" } });
    fireEvent.change(field(), { target: { value: "typed just now" } });
    open();
    click("note-template-append");
    expect(field().value.startsWith("typed just now\n\n---\n\n## Why I starred this")).toBe(true);
    await act(async () => void fireEvent.blur(field()));
    expect(onUpdateNote.mock.lastCall![1]).toBe(field().value);
  });

  it("saves when the reader moves on without leaving the field first", async () => {
    const onUpdateNote = setup();
    open();
    click("note-template-insert");
    const text = field().value;
    fireEvent.keyDown(screen.getByTestId("triage-drawer"), { key: "j" });
    expect(screen.getByTestId("triage-drawer").dataset.repo).toBe("acme/two");
    await Promise.resolve();
    expect(onUpdateNote.mock.calls).toEqual([["acme/one", text, ["cli"]]]);
    expect(field().value).toBe("");
  });

  it("changes nothing on Cancel, Escape or the backdrop, and closes only the picker", () => {
    const onClose = vi.fn();
    const onUpdateNote = setup({ notes: { "acme/one": "mine" }, onClose });
    for (const leave of [
      () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
      () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
      () => fireEvent.click(screen.getByTestId("note-template-dialog").parentElement!),
    ]) {
      open();
      pick("production-risk");
      leave();
      expect(screen.queryByTestId("note-template-dialog")).toBeNull();
      expect(document.activeElement).toBe(screen.getByTestId("note-template-open"));
      expect(field().value).toBe("mine");
    }
    expect(onClose).not.toHaveBeenCalled();
    expect(onUpdateNote).not.toHaveBeenCalled();
  });

  it("leaves the shortcuts of the drawer alone while it is open", () => {
    setup();
    const dialog = open();
    fireEvent.keyDown(dialog, { key: "j" });
    fireEvent.keyDown(dialog, { key: "n" });
    expect(screen.getByTestId("triage-drawer").dataset.repo).toBe("acme/one");
    expect(screen.getByTestId("note-template-dialog")).toBe(dialog);
  });

  it("does not add a template twice, shows its progress and suggests the next one", () => {
    const text = renderNoteTemplate("starred-reason", "ja").replace("- [ ]", "- [x]");
    setup({ notes: { "acme/one": text } });
    const dialog = open();
    expect(within(dialog).getByRole<HTMLInputElement>("radio", { name: "Trial plan" }).checked).toBe(true);
    const used = within(dialog).getByRole("radio", { name: "Why I starred this" });
    expect(document.getElementById(used.getAttribute("aria-describedby")!)!.textContent).toBe(
      "In your note · 1 of 3 done",
    );
    fireEvent.click(used);
    expect(screen.getByTestId("note-template-status").textContent).toContain("already has this template");
    for (const id of ["note-template-insert", "note-template-append"]) {
      expect(screen.getByTestId<HTMLButtonElement>(id).disabled).toBe(true);
    }
  });

  it("explains why a very long note takes no template", () => {
    setup({ notes: { "acme/one": "x".repeat(MAX_TEMPLATED_NOTE_LENGTH) } });
    open();
    expect(screen.getByTestId("note-template-status").textContent).toContain("too long");
    expect(screen.getByTestId<HTMLButtonElement>("note-template-append").disabled).toBe(true);
  });

  it("offers no templates where the note cannot be edited", () => {
    render(
      <TriageDrawer
        repo={one}
        brief={null}
        starredBy={[]}
        decision={{ repo: one.fullName, decision: "keep", decidedAt: "2026-12-16T00:00:00Z", note: "mine" }}
        loading={false}
        llmEnabled={false}
        locale="en"
        onClose={noop}
        onRefresh={noop}
        onDecide={noop}
        onUndo={noop}
      />,
    );
    expect(screen.queryByTestId("note-template-open")).toBeNull();
  });
});

describe("the picker", () => {
  it.each(SUPPORTED_LOCALES)("previews and names everything in %s", (locale) => {
    setup({ locale });
    const dialog = open();
    const copy = NOTE_TEMPLATE_STRINGS[locale];
    expect(dialog.getAttribute("aria-label")).toBe(copy.title);
    expect(within(dialog).getByRole("group", { name: copy.choose })).toBeTruthy();
    for (const template of listNoteTemplates(locale)) {
      const radio = within(dialog).getByRole("radio", { name: template.title });
      fireEvent.click(radio);
      const preview = within(dialog).getByRole("region", { name: copy.preview }).textContent!;
      for (const text of [
        template.title,
        ...template.prompts.flatMap(({ label, hint }) => [label, hint]),
        ...template.checklist,
      ]) {
        expect(preview).toContain(text);
      }
    }
    fireEvent.click(within(dialog).getByRole("button", { name: copy.insert }));
    expect(field().value).toBe(renderNoteTemplate("first-contribution", locale));
  });

  it("has different text in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(NOTE_TEMPLATE_STRINGS[locale])).toEqual(Object.keys(NOTE_TEMPLATE_STRINGS.en));
      if (locale === "en") continue;
      for (const [key, text] of Object.entries(NOTE_TEMPLATE_STRINGS[locale])) {
        expect(text).not.toBe(NOTE_TEMPLATE_STRINGS.en[key as "title"]);
      }
    }
  });
});

describe("the short note form of a Library row", () => {
  const edit = (note: string) => {
    const onUpdateNote = vi.fn();
    const star: UnifiedStarItem = {
      ...one,
      note,
      tags: [],
      starredAt: null,
      keptAt: null,
      collections: [],
      curators: [],
      fromAsterismKeep: true,
      fromGithubStar: false,
      usageStatus: "inbox",
    };
    render(
      <ul>
        <LibraryRepoCard
          tr={createTranslator("en")}
          locale="en"
          entry={toLibraryEntries([star], { summaries: {}, briefs: {} })[0]}
          repo={one}
          collections={[]}
          selected={false}
          onToggleSelected={noop}
          onOpen={noop}
          onUpdateNote={onUpdateNote}
          onRemove={noop}
        />
      </ul>,
    );
    fireEvent.click(screen.getByRole("button", { name: note ? "Edit note" : "Add note" }));
    return { onUpdateNote, input: screen.getByPlaceholderText(/short note/) as HTMLTextAreaElement };
  };

  it("keeps the lines of a note made from a template", () => {
    const text = renderNoteTemplate("trial-plan", "en");
    const { onUpdateNote, input } = edit(text);
    expect(input.tagName).toBe("TEXTAREA");
    expect(input.value).toBe(text);
    fireEvent.change(input, { target: { value: `${text}\nmore` } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(onUpdateNote).toHaveBeenCalledWith({ note: { from: text, to: `${text}\nmore` } });
  });

  it("stays a single line for a short note", () => {
    expect(edit("short").input.tagName).toBe("INPUT");
  });
});
