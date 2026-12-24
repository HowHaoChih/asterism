// @vitest-environment happy-dom
/**
 * The notes and journal search modal: full-text search over personal notes, open to-do
 * filtering, structured highlighting, five languages.
 *
 * The modal is a pure view over a report the engine produces, so the tests drive it the way
 * the host does: plain data in, plain callbacks out.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  NOTES_JOURNAL_SEARCH_LOCALES,
  NotesJournalSearchModal,
  isSafeRepoFullName,
  resolveNotesJournalSearchLocale,
  safeJournalCount,
  safeJournalScore,
  type NoteSearchHitView,
  type NotesJournalSearchModalProps,
  type NotesJournalSearchQuery,
  type NotesJournalSearchReportView,
} from "../src/components/NotesJournalSearchModal";

afterEach(() => {
  cleanup();
});

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

const HIT_ONE: NoteSearchHitView = {
  fullName: "howhaochih/asterism",
  language: "TypeScript",
  tags: ["ai", "tooling"],
  updatedAt: "2026-12-20T09:00:00.000Z",
  score: 12.5,
  snippetSegments: [
    { text: "先研究 ", matched: false },
    { text: "notesJournalSearch", matched: true },
    { text: " 引擎再做 UI", matched: false },
  ],
  openTodoCount: 2,
  doneTodoCount: 1,
};

const HIT_TWO: NoteSearchHitView = {
  fullName: "vuejs/core",
  language: null,
  tags: [],
  updatedAt: null,
  score: 3,
  snippetSegments: [{ text: "待辦：補上效能測試", matched: false }],
  openTodoCount: 0,
  doneTodoCount: 3,
};

const reportOf = (
  over: Partial<NotesJournalSearchReportView> = {},
): NotesJournalSearchReportView => ({
  query: "",
  totalNotesIndexed: 12,
  totalHits: 2,
  hits: [HIT_ONE, HIT_TWO],
  totalOpenTodos: 5,
  ...over,
});

function renderModal(over: Partial<NotesJournalSearchModalProps> = {}) {
  const props: NotesJournalSearchModalProps = {
    open: true,
    locale: "zh-TW",
    availableLanguages: ["TypeScript", "Rust"],
    availableTags: ["ai", "tooling"],
    report: reportOf(),
    onQueryChange: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  const utils = render(<NotesJournalSearchModal {...props} />);
  return { ...utils, props };
}

const type = (value: string): void => {
  const input = screen.getByTestId("notes-journal-search-query") as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
};

const lastQuery = (spy: ReturnType<typeof vi.fn>): NotesJournalSearchQuery =>
  spy.mock.calls[spy.mock.calls.length - 1][0] as NotesJournalSearchQuery;

const SOURCE = readFileSync(
  resolve(__dirname, "../src/components/NotesJournalSearchModal.tsx"),
  "utf8",
);

/* -------------------------------------------------------------------------- */
/* Tests                                                                      */
/* -------------------------------------------------------------------------- */

describe("NotesJournalSearchModal", () => {
  describe("shell", () => {
    it("renders nothing while it is closed", () => {
      const { container } = renderModal({ open: false });
      expect(container.innerHTML).toBe("");
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("renders a modal dialog", () => {
      renderModal();
      const dialog = screen.getByRole("dialog");
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      expect(dialog.getAttribute("tabindex")).toBe("-1");
    });

    it("names the dialog with its own heading", () => {
      renderModal();
      const dialog = screen.getByRole("dialog");
      const labelledBy = dialog.getAttribute("aria-labelledby") ?? "";
      expect(labelledBy.length).toBeGreaterThan(0);
      const heading = document.getElementById(labelledBy);
      expect(heading?.textContent).toBe("星標筆記全文檢索");
    });

    it("shows the localized title", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-title").textContent).toBe("星標筆記全文檢索");
    });

    it("explains what the dialog does", () => {
      renderModal();
      expect(screen.getByRole("dialog").textContent).toContain("個人筆記");
    });

    it("gives the close button an accessible name", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-close").getAttribute("aria-label")).toBe(
        "關閉星標筆記全文檢索",
      );
    });

    it("renders the dialog into the document body", () => {
      renderModal();
      expect(document.body.contains(screen.getByRole("dialog"))).toBe(true);
    });

    it("marks the dialog surface with the language it speaks", () => {
      renderModal({ locale: "ja" });
      const surface = screen.getByRole("dialog").parentElement;
      expect(surface?.getAttribute("lang")).toBe("ja");
    });
  });

  describe("overview numbers", () => {
    it("tells how many notes are indexed", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-kpi-indexed").textContent).toContain("12");
    });

    it("tells how many notes matched", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-kpi-hits").textContent).toContain("2");
    });

    it("tells how many open to-do items the library carries", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-kpi-open-todos").textContent).toContain("5");
    });

    it("never prints NaN for a broken indexed count", () => {
      renderModal({ report: reportOf({ totalNotesIndexed: Number.NaN }) });
      const kpi = screen.getByTestId("notes-journal-search-kpi-indexed");
      expect(kpi.textContent).toContain("0");
      expect(kpi.textContent).not.toContain("NaN");
    });

    it("never prints NaN for a broken hit count", () => {
      renderModal({ report: reportOf({ totalHits: Number.NaN }) });
      const kpi = screen.getByTestId("notes-journal-search-kpi-hits");
      expect(kpi.textContent).not.toContain("NaN");
    });

    it("never prints NaN for a broken open to-do total", () => {
      renderModal({ report: reportOf({ totalOpenTodos: Number.NaN }) });
      const kpi = screen.getByTestId("notes-journal-search-kpi-open-todos");
      expect(kpi.textContent).toContain("0");
      expect(kpi.textContent).not.toContain("NaN");
    });

    it("never prints a negative count", () => {
      renderModal({ report: reportOf({ totalNotesIndexed: -8, totalOpenTodos: -3 }) });
      expect(screen.getByTestId("notes-journal-search-kpi-indexed").textContent).toContain("0");
      expect(screen.getByTestId("notes-journal-search-kpi-open-todos").textContent).not.toContain("-3");
    });

    it("never prints NaN anywhere in the dialog", () => {
      renderModal({
        report: reportOf({
          totalNotesIndexed: Number.NaN,
          totalHits: Number.NaN,
          totalOpenTodos: Number.NaN,
          hits: [
            {
              ...HIT_ONE,
              openTodoCount: Number.NaN,
              doneTodoCount: Number.NaN,
              score: Number.NaN,
            },
          ],
        }),
      });
      expect(screen.getByRole("dialog").textContent ?? "").not.toContain("NaN");
    });

    it("shows the engine summary when there is one", () => {
      renderModal({ report: reportOf({ summaryText: "你的筆記集中在 AI 工具鏈。" }) });
      expect(screen.getByTestId("notes-journal-search-summary").textContent).toBe(
        "你的筆記集中在 AI 工具鏈。",
      );
    });

    it("hides the engine summary when there is none", () => {
      renderModal();
      expect(screen.queryByTestId("notes-journal-search-summary")).toBeNull();
    });
  });

  describe("search words", () => {
    it("shows the query the report was produced for", () => {
      renderModal({ report: reportOf({ query: "notes" }) });
      expect((screen.getByTestId("notes-journal-search-query") as HTMLInputElement).value).toBe(
        "notes",
      );
    });

    it("reports the typed words through onQueryChange", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      type("notes");
      expect(onQueryChange).toHaveBeenCalledTimes(1);
      expect(lastQuery(onQueryChange)).toEqual({
        query: "notes",
        language: null,
        tag: null,
        onlyWithOpenTodos: false,
      });
    });

    it("keeps the other filters when the words change", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      fireEvent.click(screen.getByTestId("notes-journal-search-only-open-todos"));
      type("notes");
      const query = lastQuery(onQueryChange);
      expect(query.query).toBe("notes");
      expect(query.onlyWithOpenTodos).toBe(true);
    });

    it("clears the words with the clear button", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange, report: reportOf({ query: "notes" }) });
      fireEvent.click(screen.getByTestId("notes-journal-search-clear-query"));
      expect(lastQuery(onQueryChange).query).toBe("");
      expect((screen.getByTestId("notes-journal-search-query") as HTMLInputElement).value).toBe("");
    });

    it("disables the clear button when there is nothing to clear", () => {
      renderModal();
      expect(
        (screen.getByTestId("notes-journal-search-clear-query") as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    it("teaches the phrase syntax in the placeholder", () => {
      renderModal({ locale: "en" });
      expect(
        screen.getByTestId("notes-journal-search-query").getAttribute("placeholder") ?? "",
      ).toContain('"');
    });

    it("gives the search field an accessible name", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-query").getAttribute("aria-label")).toBe(
        "搜尋筆記內容",
      );
    });

    it("follows a query the host changed", () => {
      const { rerender } = renderModal();
      const next: NotesJournalSearchModalProps = {
        open: true,
        locale: "zh-TW",
        report: reportOf({ query: "release plan" }),
        onQueryChange: vi.fn(),
        onClose: vi.fn(),
      };
      rerender(<NotesJournalSearchModal {...next} />);
      expect((screen.getByTestId("notes-journal-search-query") as HTMLInputElement).value).toBe(
        "release plan",
      );
    });
  });

  describe("open to-do filter", () => {
    it("is not pressed by default", () => {
      renderModal();
      expect(
        screen.getByTestId("notes-journal-search-only-open-todos").getAttribute("aria-pressed"),
      ).toBe("false");
    });

    it("turns the open to-do filter on", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      fireEvent.click(screen.getByTestId("notes-journal-search-only-open-todos"));
      expect(lastQuery(onQueryChange).onlyWithOpenTodos).toBe(true);
    });

    it("turns the open to-do filter off again", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      const toggle = screen.getByTestId("notes-journal-search-only-open-todos");
      fireEvent.click(toggle);
      fireEvent.click(toggle);
      expect(lastQuery(onQueryChange).onlyWithOpenTodos).toBe(false);
    });

    it("keeps the pressed state in sync", () => {
      renderModal();
      const toggle = screen.getByTestId("notes-journal-search-only-open-todos");
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-pressed")).toBe("false");
    });
  });

  describe("language and tag filters", () => {
    it("hides the language filter when the library has no language", () => {
      renderModal({ availableLanguages: [] });
      expect(screen.queryByTestId("notes-journal-search-language")).toBeNull();
    });

    it("shows the language filter when the library has languages", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-language")).toBeTruthy();
    });

    it("hides the tag filter when the library has no tag", () => {
      renderModal({ availableTags: [] });
      expect(screen.queryByTestId("notes-journal-search-tag")).toBeNull();
    });

    it("shows the tag filter when the library has tags", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-tag")).toBeTruthy();
    });

    it("offers every language and the all option", () => {
      renderModal();
      const select = screen.getByTestId("notes-journal-search-language") as HTMLSelectElement;
      const values = Array.from(select.options).map((option) => option.value);
      expect(values).toEqual(["", "TypeScript", "Rust"]);
    });

    it("reports the chosen language", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      fireEvent.change(screen.getByTestId("notes-journal-search-language"), {
        target: { value: "Rust" },
      });
      expect(lastQuery(onQueryChange).language).toBe("Rust");
    });

    it("falls back to every language", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      const select = screen.getByTestId("notes-journal-search-language");
      fireEvent.change(select, { target: { value: "Rust" } });
      fireEvent.change(select, { target: { value: "" } });
      expect(lastQuery(onQueryChange).language).toBeNull();
    });

    it("reports the chosen tag", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      fireEvent.change(screen.getByTestId("notes-journal-search-tag"), {
        target: { value: "tooling" },
      });
      expect(lastQuery(onQueryChange).tag).toBe("tooling");
    });

    it("falls back to every tag", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      const select = screen.getByTestId("notes-journal-search-tag");
      fireEvent.change(select, { target: { value: "tooling" } });
      fireEvent.change(select, { target: { value: "" } });
      expect(lastQuery(onQueryChange).tag).toBeNull();
    });

    it("keeps the language when the tag changes", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange });
      fireEvent.change(screen.getByTestId("notes-journal-search-language"), {
        target: { value: "Rust" },
      });
      fireEvent.change(screen.getByTestId("notes-journal-search-tag"), {
        target: { value: "ai" },
      });
      const query = lastQuery(onQueryChange);
      expect(query.language).toBe("Rust");
      expect(query.tag).toBe("ai");
    });
  });

  describe("hits", () => {
    it("renders one card per hit", () => {
      renderModal();
      expect(document.querySelectorAll("[data-testid^='notes-journal-search-hit-']")).toHaveLength(2);
    });

    it("shows the repository of a hit", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-open-repo-0").textContent).toContain(
        "howhaochih/asterism",
      );
    });

    it("opens the repository when the button is pressed", () => {
      const onOpenRepo = vi.fn();
      renderModal({ onOpenRepo });
      fireEvent.click(screen.getByTestId("notes-journal-search-open-repo-0"));
      expect(onOpenRepo).toHaveBeenCalledTimes(1);
      expect(onOpenRepo).toHaveBeenCalledWith("howhaochih/asterism");
    });

    it("shows an illegal repository name as plain text", () => {
      renderModal({
        report: reportOf({
          hits: [{ ...HIT_ONE, fullName: "../../etc/passwd" }],
          totalHits: 1,
        }),
      });
      expect(screen.queryByTestId("notes-journal-search-open-repo-0")).toBeNull();
      expect(screen.getByTestId("notes-journal-search-repo-text-0").textContent).toBe(
        "../../etc/passwd",
      );
    });

    it("never opens an illegal repository name", () => {
      const onOpenRepo = vi.fn();
      renderModal({
        onOpenRepo,
        report: reportOf({
          hits: [{ ...HIT_ONE, fullName: "not a repo" }],
          totalHits: 1,
        }),
      });
      expect(onOpenRepo).not.toHaveBeenCalled();
    });

    it("shows the language of a hit", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-language-0").textContent).toBe("TypeScript");
    });

    it("names the unknown language when a hit has none", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-language-1").textContent).toBe("未標示語言");
    });

    it("shows the tags of a hit", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-tag-0-0").textContent).toBe("ai");
      expect(screen.getByTestId("notes-journal-search-tag-0-1").textContent).toBe("tooling");
    });

    it("shows the open to-do badge of a hit", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-open-todos-0").textContent).toContain("2");
    });

    it("shows the finished to-do badge of a hit", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-done-todos-0").textContent).toContain("1");
    });

    it("never prints NaN for a broken to-do count", () => {
      renderModal({
        report: reportOf({
          hits: [{ ...HIT_ONE, openTodoCount: Number.NaN, doneTodoCount: -2 }],
          totalHits: 1,
        }),
      });
      expect(screen.getByTestId("notes-journal-search-open-todos-0").textContent).not.toContain(
        "NaN",
      );
      expect(screen.getByTestId("notes-journal-search-done-todos-0").textContent).not.toContain("-2");
    });

    it("shows the match score of a hit", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-score-0").textContent).toContain("12.5");
    });

    it("never prints NaN for a broken score", () => {
      renderModal({
        report: reportOf({
          hits: [{ ...HIT_ONE, score: Number.NaN }],
          totalHits: 1,
        }),
      });
      expect(screen.getByTestId("notes-journal-search-score-0").textContent).not.toContain("NaN");
    });

    it("shows when the note was last written", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-updated-0").textContent).toContain(
        "2026-12-20",
      );
    });

    it("hides the timestamp when the note has none", () => {
      renderModal();
      expect(screen.queryByTestId("notes-journal-search-updated-1")).toBeNull();
    });
  });

  describe("structured highlighting", () => {
    it("renders a matched segment as a mark element", () => {
      renderModal();
      const mark = screen.getByTestId("notes-journal-search-mark-0-1");
      expect(mark.tagName).toBe("MARK");
      expect(mark.textContent).toBe("notesJournalSearch");
    });

    it("renders the rest of the snippet as plain spans", () => {
      renderModal();
      const span = screen.getByTestId("notes-journal-search-span-0-0");
      expect(span.tagName).toBe("SPAN");
      expect(span.textContent).toBe("先研究 ");
    });

    it("keeps every segment of a snippet", () => {
      renderModal();
      const snippet = screen.getByTestId("notes-journal-search-snippet-0");
      expect(snippet.textContent).toBe("先研究 notesJournalSearch 引擎再做 UI");
    });

    it("marks every matched segment", () => {
      renderModal({
        report: reportOf({
          hits: [
            {
              ...HIT_ONE,
              snippetSegments: [
                { text: "a", matched: true },
                { text: "b", matched: false },
                { text: "c", matched: true },
              ],
            },
          ],
          totalHits: 1,
        }),
      });
      expect(screen.getByTestId("notes-journal-search-mark-0-0").tagName).toBe("MARK");
      expect(screen.getByTestId("notes-journal-search-mark-0-2").tagName).toBe("MARK");
      expect(screen.getByTestId("notes-journal-search-span-0-1").tagName).toBe("SPAN");
    });

    it("renders markup in a note as text, never as HTML", () => {
      const attack = '<img src=x onerror="alert(1)">';
      renderModal({
        report: reportOf({
          hits: [{ ...HIT_ONE, snippetSegments: [{ text: attack, matched: true }] }],
          totalHits: 1,
        }),
      });
      expect(document.querySelector("img")).toBeNull();
      expect(screen.getByTestId("notes-journal-search-snippet-0").textContent).toContain(attack);
    });

    it("renders a script tag in a note as text", () => {
      const attack = "<script>alert(1)</script>";
      renderModal({
        report: reportOf({
          hits: [{ ...HIT_ONE, snippetSegments: [{ text: attack, matched: false }] }],
          totalHits: 1,
        }),
      });
      expect(document.querySelector("script")).toBeNull();
      expect(screen.getByTestId("notes-journal-search-snippet-0").textContent).toContain(attack);
    });
  });

  describe("empty states", () => {
    it("explains that no note is indexed at all", () => {
      renderModal({ report: reportOf({ totalNotesIndexed: 0, totalHits: 0, hits: [] }) });
      expect(screen.getByTestId("notes-journal-search-empty-notes").textContent).toContain(
        "還沒有任何個人筆記",
      );
    });

    it("offers a clear action when no note is indexed", () => {
      const onQueryChange = vi.fn();
      renderModal({
        onQueryChange,
        report: reportOf({ totalNotesIndexed: 0, totalHits: 0, hits: [] }),
      });
      fireEvent.click(screen.getByTestId("notes-journal-search-clear-filters-empty-notes"));
      expect(lastQuery(onQueryChange)).toEqual({
        query: "",
        language: null,
        tag: null,
        onlyWithOpenTodos: false,
      });
    });

    it("explains that no note matches the filters", () => {
      renderModal({ report: reportOf({ totalHits: 0, hits: [] }) });
      expect(screen.getByTestId("notes-journal-search-empty-results").textContent).toContain(
        "沒有符合條件的筆記",
      );
    });

    it("clears the filters from the empty state", () => {
      const onQueryChange = vi.fn();
      renderModal({ onQueryChange, report: reportOf({ totalHits: 0, hits: [] }) });
      fireEvent.click(screen.getByTestId("notes-journal-search-clear-filters"));
      expect(lastQuery(onQueryChange)).toEqual({
        query: "",
        language: null,
        tag: null,
        onlyWithOpenTodos: false,
      });
    });

    it("keeps the clear action available while a filter is active", () => {
      renderModal();
      type("notes");
      expect(screen.getByTestId("notes-journal-search-clear-filters-inline")).toBeTruthy();
    });

    it("hides the clear action when nothing is filtered", () => {
      renderModal();
      expect(screen.queryByTestId("notes-journal-search-clear-filters-inline")).toBeNull();
    });
  });

  describe("closing", () => {
    it("closes on Escape", () => {
      const onClose = vi.fn();
      renderModal({ onClose });
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes when the close button is pressed", () => {
      const onClose = vi.fn();
      renderModal({ onClose });
      fireEvent.click(screen.getByTestId("notes-journal-search-close"));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes when the backdrop is clicked", () => {
      const onClose = vi.fn();
      renderModal({ onClose });
      const backdrop = document.querySelector<HTMLElement>(".drawer-backdrop");
      expect(backdrop).toBeTruthy();
      fireEvent.click(backdrop as HTMLElement);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("five languages", () => {
    it("renders the Traditional Chinese copy", () => {
      renderModal({ locale: "zh-TW" });
      expect(screen.getByTestId("notes-journal-search-title").textContent).toBe("星標筆記全文檢索");
      expect(screen.getByTestId("notes-journal-search-only-open-todos").textContent).toContain(
        "未完成待辦",
      );
    });

    it("renders the Simplified Chinese copy", () => {
      renderModal({ locale: "zh-CN" });
      expect(screen.getByTestId("notes-journal-search-title").textContent).toBe("星标笔记全文检索");
      expect(screen.getByTestId("notes-journal-search-only-open-todos").textContent).toContain(
        "未完成待办",
      );
    });

    it("renders the English copy", () => {
      renderModal({ locale: "en" });
      expect(screen.getByTestId("notes-journal-search-title").textContent).toBe(
        "Notes and journal search",
      );
      expect(screen.getByTestId("notes-journal-search-only-open-todos").textContent).toContain(
        "open todos",
      );
    });

    it("renders the Japanese copy", () => {
      renderModal({ locale: "ja" });
      expect(screen.getByTestId("notes-journal-search-title").textContent).toBe("スターノート全文検索");
      expect(screen.getByTestId("notes-journal-search-only-open-todos").textContent).toContain(
        "未完了",
      );
    });

    it("renders the Korean copy", () => {
      renderModal({ locale: "ko" });
      expect(screen.getByTestId("notes-journal-search-title").textContent).toBe("스타 노트 전문 검색");
      expect(screen.getByTestId("notes-journal-search-only-open-todos").textContent).toContain(
        "미완료",
      );
    });

    it("falls back to English for an unknown locale", () => {
      renderModal({ locale: "fr-FR" });
      expect(screen.getByTestId("notes-journal-search-title").textContent).toBe(
        "Notes and journal search",
      );
    });

    it("falls back to English when no locale is given", () => {
      renderModal({ locale: undefined });
      expect(screen.getByTestId("notes-journal-search-title").textContent).toBe(
        "Notes and journal search",
      );
    });

    it("keeps every locale complete", () => {
      for (const locale of NOTES_JOURNAL_SEARCH_LOCALES) {
        cleanup();
        renderModal({ locale });
        expect(screen.getByTestId("notes-journal-search-title").textContent?.length ?? 0).toBeGreaterThan(
          0,
        );
        expect(
          screen.getByTestId("notes-journal-search-query").getAttribute("aria-label"),
        ).toBeTruthy();
        expect(
          screen.getByTestId("notes-journal-search-query").getAttribute("placeholder"),
        ).toBeTruthy();
        expect(screen.getByTestId("notes-journal-search-only-open-todos").textContent).toBeTruthy();
        expect(screen.getByTestId("notes-journal-search-close").getAttribute("aria-label")).toBeTruthy();
        expect(screen.getByTestId("notes-journal-search-kpi-indexed").textContent).toBeTruthy();
      }
    });

    it("resolves locales to the five shipped catalogues", () => {
      expect(resolveNotesJournalSearchLocale("zh-TW")).toBe("zh-TW");
      expect(resolveNotesJournalSearchLocale("zh-CN")).toBe("zh-CN");
      expect(resolveNotesJournalSearchLocale("en")).toBe("en");
      expect(resolveNotesJournalSearchLocale("ja")).toBe("ja");
      expect(resolveNotesJournalSearchLocale("ko")).toBe("ko");
      expect(resolveNotesJournalSearchLocale("en-US")).toBe("en");
      expect(resolveNotesJournalSearchLocale("de")).toBe("en");
      expect(resolveNotesJournalSearchLocale(undefined)).toBe("en");
    });
  });

  describe("accessibility and safety", () => {
    it("keeps every accessible name inside its visible text", () => {
      renderModal();
      const dialog = screen.getByRole("dialog");
      const labelled = Array.from(
        dialog.querySelectorAll<HTMLElement>("button[aria-label], a[aria-label], input[aria-label]"),
      );
      expect(labelled.length).toBeGreaterThan(0);
      for (const element of labelled) {
        const visible = (element.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!visible) continue;
        expect(element.getAttribute("aria-label") ?? "").toContain(visible);
      }
    });

    it("names the filters with their visible labels", () => {
      renderModal();
      const language = screen.getByTestId("notes-journal-search-language");
      const languageLabel = document.getElementById(language.getAttribute("aria-labelledby") ?? "");
      expect(languageLabel?.textContent?.trim()).toBe("語言篩選");
      const tag = screen.getByTestId("notes-journal-search-tag");
      const tagLabel = document.getElementById(tag.getAttribute("aria-labelledby") ?? "");
      expect(tagLabel?.textContent?.trim()).toBe("標籤篩選");
    });

    it("exposes the pressed state of the open to-do toggle", () => {
      renderModal();
      expect(
        screen.getByTestId("notes-journal-search-only-open-todos").getAttribute("aria-pressed"),
      ).toMatch(/true|false/);
    });

    it("names the result list", () => {
      renderModal();
      expect(screen.getByTestId("notes-journal-search-list").getAttribute("aria-label")).toBe(
        "筆記命中結果",
      );
    });

    it("never uses an HTML escape hatch", () => {
      expect(SOURCE).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
    });

    it("never hardcodes a colour", () => {
      expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(SOURCE).not.toMatch(/\brgba?\(/);
      expect(SOURCE).not.toMatch(/\bhsla?\(/);
    });

    it("stays independent from the core engine", () => {
      expect(SOURCE).not.toMatch(/import[^;]*@asterism\/core/);
      expect(SOURCE).not.toMatch(/from\s+["'][^"']*notesJournalSearch/);
    });

    it("keeps the dialog inside a 390px viewport", () => {
      Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
      renderModal();
      const dialog = screen.getByRole("dialog");
      expect(dialog.className.match(/\b(max-)?w-\S+/g)).toEqual(["w-full", "max-w-[680px]"]);
      expect(dialog.className).toContain("overflow-hidden");
      const wide = Array.from(dialog.querySelectorAll<HTMLElement>("[style]")).filter((element) =>
        /width:\s*\d+px/.test(element.getAttribute("style") ?? ""),
      );
      expect(wide).toHaveLength(0);
    });

    it("lets long text wrap instead of overflowing", () => {
      renderModal();
      expect(SOURCE).toContain("overflow-x-hidden");
      expect(SOURCE).toContain("[overflow-wrap:anywhere]");
      expect(SOURCE).toContain("max-w-full");
    });
  });

  describe("helpers", () => {
    it("turns any number into a printable count", () => {
      expect(safeJournalCount(12)).toBe(12);
      expect(safeJournalCount(0)).toBe(0);
      expect(safeJournalCount(-4)).toBe(0);
      expect(safeJournalCount(Number.NaN)).toBe(0);
      expect(safeJournalCount(Number.POSITIVE_INFINITY)).toBe(0);
      expect(safeJournalCount(4.7)).toBe(4);
      expect(safeJournalCount(undefined)).toBe(0);
    });

    it("turns any score into a printable number", () => {
      expect(safeJournalScore(12.5)).toBe("12.5");
      expect(safeJournalScore(0)).toBe("0");
      expect(safeJournalScore(-1)).toBe("0");
      expect(safeJournalScore(Number.NaN)).toBe("0");
      expect(safeJournalScore(undefined)).toBe("0");
    });

    it("accepts only real repository names", () => {
      expect(isSafeRepoFullName("howhaochih/asterism")).toBe(true);
      expect(isSafeRepoFullName("vuejs/core")).toBe(true);
      expect(isSafeRepoFullName("no-slash")).toBe(false);
      expect(isSafeRepoFullName("../../etc/passwd")).toBe(false);
      expect(isSafeRepoFullName("owner/repo/extra")).toBe(false);
      expect(isSafeRepoFullName("https://github.com/owner/repo")).toBe(false);
      expect(isSafeRepoFullName("owner/ repo")).toBe(false);
      expect(isSafeRepoFullName("")).toBe(false);
      expect(isSafeRepoFullName(null)).toBe(false);
    });
  });
});
