// @vitest-environment happy-dom
/** What a finger needs in the drawer's tags, the triage note and the Gist page of the settings. */
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  SUPPORTED_LOCALES,
  type AsterismState,
  type Decision,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { ensureLocaleLoaded, t } from "../src/i18n";
import type { UnifiedRow } from "../src/views/explore/types";
import { ZenTriageModal } from "../src/views/explore/ZenTriageModal";
import { GIST_STUDIO_SECTION_COPY } from "../src/views/settings/GistStudioSection";
import { SettingsView, type SettingsViewProps } from "../src/views/SettingsView";

const LOCALES = [...SUPPORTED_LOCALES] as SupportedLocale[];
const noop = () => {};

beforeAll(async () => {
  await Promise.all(LOCALES.map(ensureLocaleLoaded));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const toRepo = (fullName: string): Repo => ({
  fullName,
  description: `About ${fullName}`,
  language: "Go",
  stars: 1234,
  topics: [],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-12-01T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
  license: "MIT",
});

describe("tags in the drawer", () => {
  const onSave = vi.fn();

  function Harness({ locale }: { locale: SupportedLocale }) {
    const [decision, setDecision] = useState<Decision>({
      repo: "a/one",
      decision: "keep",
      decidedAt: "2026-12-01T00:00:00Z",
      note: "",
      tags: ["cli"],
    });
    return (
      <TriageDrawer
        repo={toRepo("a/one")}
        brief={null}
        starredBy={[]}
        decision={decision}
        loading={false}
        llmEnabled={false}
        locale={locale}
        onClose={noop}
        onRefresh={noop}
        onDecide={noop}
        onUndo={noop}
        onUpdateNote={(repo, note, tags) => {
          onSave(repo, note, tags);
          setDecision((prev) => ({ ...prev, note, tags }));
        }}
      />
    );
  }

  function openTags(locale: SupportedLocale = "en") {
    onSave.mockClear();
    render(<Harness locale={locale} />);
    const notes = within(screen.getByTestId("drawer-notes"));
    const name = t(locale, "drawer.tags.aria");
    return {
      notes,
      field: notes.getByRole<HTMLInputElement>("textbox", { name }),
      add: notes.getByRole("button", { name }),
      hasTag: (tag: string) =>
        notes.queryByRole("button", { name: t(locale, "drawer.tags.remove", { tag }) }) !== null,
    };
  }

  it.each(LOCALES)("has a button that adds the typed tag and stays in the field (%s)", (locale) => {
    const { field, add, hasTag } = openTags(locale);
    expect(add.textContent).toBe(t(locale, "drawer.tags.aria"));
    fireEvent.change(field, { target: { value: "  by touch " } });
    fireEvent.click(add);
    expect(onSave).toHaveBeenCalledExactlyOnceWith("a/one", "", ["cli", "by touch"]);
    expect(hasTag("by touch")).toBe(true);
    expect(field.value).toBe("");
    expect(document.activeElement).toBe(field);
  });

  it("only goes to the field when nothing is typed", () => {
    const { field, add } = openTags();
    fireEvent.change(field, { target: { value: "  " } });
    fireEvent.click(add);
    expect(onSave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  const submits = {
    button: (_field: HTMLElement, add: HTMLElement) => fireEvent.click(add),
    Enter: (field: HTMLElement) => fireEvent.keyDown(field, { key: "Enter" }),
  };

  it.each(["button", "Enter"] as const)("keeps a repeated or too long tag to correct (%s)", (way) => {
    const { notes, field, add } = openTags();
    const status = notes.getByRole("status");
    const long = "x".repeat(49);
    for (const draft of ["cli", long]) {
      fireEvent.change(field, { target: { value: draft } });
      expect(status.textContent).toBe("");
      submits[way](field, add);
      expect(field.value).toBe(draft);
      expect(status.textContent).not.toBe("");
      expect(field.getAttribute("aria-invalid")).toBe("true");
    }
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: long.slice(1) } });
    expect(field.getAttribute("aria-invalid")).toBeNull();
    submits[way](field, add);
    expect(onSave).toHaveBeenCalledExactlyOnceWith("a/one", "", ["cli", long.slice(1)]);
  });

  it("does not send a word that is still being composed", () => {
    const { field, add } = openTags();
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "ㄍㄨㄥ" } });
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    fireEvent.click(add);
    expect(onSave).not.toHaveBeenCalled();
    expect(field.value).toBe("ㄍㄨㄥ");
    fireEvent.change(field, { target: { value: "工具" } });
    fireEvent.compositionEnd(field);
    fireEvent.click(add);
    expect(onSave).toHaveBeenCalledExactlyOnceWith("a/one", "", ["cli", "工具"]);
  });
});

describe("the note of focus triage", () => {
  const onDecide = vi.fn();
  const drafts = new Map<string, string>();

  function openNote(locale: SupportedLocale = "en") {
    onDecide.mockClear();
    drafts.clear();
    const rows = ["a/one", "a/two"].map(
      (repoFullName): UnifiedRow => ({
        repoFullName,
        repo: toRepo(repoFullName),
        summary: null,
        hasBrief: false,
        kind: "consensus",
        starredBy: [],
        emphasis: "normal",
      }),
    );
    const state = {
      config: { mode: "demo", me: "me", tastemakers: [] },
      decisions: {},
      events: [],
      briefsByLang: {},
    } as unknown as AsterismState;
    render(
      <ZenTriageModal
        locale={locale}
        rows={rows}
        state={state}
        noteDrafts={drafts}
        onDecide={onDecide}
        onUndoLast={() => false}
        onClose={noop}
      />,
    );
    const card = within(screen.getByTestId("zen-card"));
    const noteButton = () =>
      screen.getByTestId("zen-card").querySelector<HTMLElement>('button[aria-keyshortcuts="N"]');
    fireEvent.click(noteButton()!);
    return { card, noteButton, field: () => card.queryByRole<HTMLTextAreaElement>("textbox") };
  }

  it.each(LOCALES)("folds by touch, shows what was typed and opens again (%s)", (locale) => {
    const { card, noteButton, field } = openNote(locale);
    fireEvent.change(field()!, { target: { value: "worth a look" } });
    const fold = card.getByRole("button", {
      name: new RegExp(t(locale, "settings.fold.collapse")),
    });
    fireEvent.click(fold);
    expect(field()).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
    expect(drafts.get("a/one")).toBe("worth a look");
    expect(noteButton()!.textContent).toContain("worth a look");
    expect(document.activeElement).toBe(screen.getByTestId("zen-triage"));

    fireEvent.click(noteButton()!);
    expect(field()!.value).toBe("worth a look");
    expect(document.activeElement).toBe(field());
    expect(field()!.selectionStart).toBe("worth a look".length);
  });

  it("goes on with the triage right after, with the note", () => {
    const { card, field } = openNote();
    fireEvent.change(field()!, { target: { value: "worth a look" } });
    fireEvent.click(card.getByRole("button", { name: /Collapse/ }));
    fireEvent.keyDown(document.activeElement!, { key: "s" });
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("a/one", "keep", "worth a look");
  });

  it("still leaves the text open after Escape", () => {
    const { field } = openNote();
    fireEvent.change(field()!, { target: { value: "worth a look" } });
    fireEvent.keyDown(field()!, { key: "Escape" });
    expect(field()!.value).toBe("worth a look");
    expect(document.activeElement).toBe(screen.getByTestId("zen-triage"));
  });
});

describe("the Gist page of the settings", () => {
  function openGist(locale: SupportedLocale, phone: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: phone && query === "(max-width: 767px)",
      media: query,
      addEventListener: noop,
      removeEventListener: noop,
    }));
    const state = createDemoState();
    const props = {
      state,
      locale,
      theme: "light",
      appearance: {},
      display: { theme: "light", onThemeChange: noop },
      githubToken: "",
      llmApiKey: "",
      llmEnabled: false,
      llmUsingLocalEnv: false,
      localBridge: { available: false, hasGithubToken: false },
      recoveryBackups: [],
      onAppearanceChange: noop,
      onUpdateConfig: noop,
      onPushGistSync: noop,
      onPullGistSync: noop,
    } as unknown as SettingsViewProps;
    const view = render(<SettingsView {...props} />);
    if (phone) fireEvent.click(view.getByTestId("settings-mobile-gist"));
    const section = view.container.querySelector<HTMLElement>('[data-section="gist"]')!;
    return [view.container.querySelector("h1")!, ...section.querySelectorAll("h2, h3")].map(
      (heading) => [heading.tagName, heading.textContent],
    );
  }

  it.each(LOCALES)("is named once on a phone, without a gap in the levels (%s)", (locale) => {
    expect(openGist(locale, true)).toEqual([
      ["H1", t(locale, "settings.nav.gist")],
      ["H2", GIST_STUDIO_SECTION_COPY[locale].title],
    ]);
  });

  it("keeps its headings on a desktop", () => {
    expect(openGist("en", false)).toEqual([
      ["H1", t("en", "settings.title")],
      ["H2", t("en", "settings.nav.gist")],
      ["H3", GIST_STUDIO_SECTION_COPY.en.title],
    ]);
  });
});
