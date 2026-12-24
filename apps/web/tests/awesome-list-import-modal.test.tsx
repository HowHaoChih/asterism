// @vitest-environment happy-dom
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  AWESOME_IMPORT_COPY,
  AWESOME_IMPORT_MAX_BYTES,
  AWESOME_IMPORT_MAX_ENTRIES,
  AwesomeListImportModal,
  parseAwesomeMarkdownFallback,
  type AwesomeImportModalEntry,
  type AwesomeImportModalPreview,
} from "../src/components/AwesomeListImportModal";

// React needs to know that this file drives the DOM.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

const SAMPLE = [
  "# Awesome Rust",
  "",
  "## Build Tools",
  "- [ripgrep](https://github.com/BurntSushi/ripgrep) - Recursive line-oriented search tool",
  "- [fd](https://github.com/sharkdp/fd) - Simple, fast alternative to find",
  "",
  "## Parsers",
  "- [nom](https://github.com/rust-lang/nom) - Parser combinator library",
  "",
].join("\n");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function entry(overrides: Partial<AwesomeImportModalEntry> = {}): AwesomeImportModalEntry {
  const fullName = overrides.fullName ?? "acme/widget";
  return {
    fullName,
    url: overrides.url ?? `https://github.com/${fullName}`,
    displayTitle: overrides.displayTitle ?? "Widget",
    description: overrides.description ?? "A small widget",
    sections: overrides.sections ?? ["Tools"],
    suggestedTags: overrides.suggestedTags ?? ["tools"],
    alreadyStarred: overrides.alreadyStarred ?? false,
  };
}

function preview(overrides: Partial<AwesomeImportModalPreview> = {}): AwesomeImportModalPreview {
  const entries = overrides.entries ?? [entry()];
  return {
    listTitle: overrides.listTitle ?? "Awesome Rust",
    entries,
    sectionGroups:
      overrides.sectionGroups ?? [
        {
          sectionPath: "Tools",
          suggestedTag: "tools",
          count: entries.length,
          repoFullNames: entries.map((item) => item.fullName),
        },
      ],
    totalLinksScanned: overrides.totalLinksScanned ?? entries.length,
    validCount: overrides.validCount ?? entries.length,
    newCount: overrides.newCount ?? entries.length,
    alreadyStarredCount: overrides.alreadyStarredCount ?? 0,
    duplicateMergedCount: overrides.duplicateMergedCount ?? 0,
    skippedCount: overrides.skippedCount ?? 0,
    truncated: overrides.truncated ?? false,
    truncatedReason: overrides.truncatedReason ?? null,
    summaryText: overrides.summaryText,
  };
}

interface Harness {
  onParseMarkdown: ReturnType<typeof vi.fn>;
  onImport: ReturnType<typeof vi.fn>;
  onClose: ReturnType<typeof vi.fn>;
}

function renderModal(
  props: Partial<{
    open: boolean;
    locale: string;
    preview: AwesomeImportModalPreview | null;
    withParser: boolean;
    onImport: (selected: readonly AwesomeImportModalEntry[], tags: boolean) => void | Promise<void>;
  }> = {},
): Harness {
  const onParseMarkdown = vi.fn((_markdown: string) => props.preview ?? preview());
  const onImport = vi.fn(props.onImport ?? (() => undefined));
  const onClose = vi.fn();
  render(
    <AwesomeListImportModal
      open={props.open ?? true}
      locale={props.locale ?? "en"}
      onParseMarkdown={props.withParser === false ? undefined : onParseMarkdown}
      onImport={onImport as (selected: readonly AwesomeImportModalEntry[], tags: boolean) => void}
      onClose={onClose}
    />,
  );
  return { onParseMarkdown, onImport, onClose };
}

function paste(text: string): void {
  fireEvent.change(screen.getByTestId("awesome-import-markdown"), { target: { value: text } });
}

async function pickFile(name: string, content: Blob | string): Promise<void> {
  const input = screen.getByTestId("awesome-import-file") as HTMLInputElement;
  const file = typeof content === "string" ? new File([content], name) : content;
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
}

const dialog = () => screen.getByRole("dialog");
const confirmButton = () => screen.getByTestId("awesome-import-confirm") as HTMLButtonElement;
const selectedCount = () => screen.getByTestId("awesome-import-selected-count").textContent ?? "";
const listRows = () => screen.queryAllByTestId(/^awesome-import-entry-/);

function source(): string {
  const candidates = [
    resolve(process.cwd(), "src/components/AwesomeListImportModal.tsx"),
    resolve(process.cwd(), "apps/web/src/components/AwesomeListImportModal.tsx"),
  ];
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, "utf8");
  }
  throw new Error("AwesomeListImportModal.tsx not found next to the test runner");
}

/** The visible text of a control: its label first, then its own content. */
function visibleText(element: Element): string {
  // The dialog is named after its heading, not after everything it contains.
  if (element.getAttribute("role") === "dialog") {
    return element.querySelector("h2")?.textContent?.trim() ?? "";
  }
  const id = element.getAttribute("id");
  const labelled =
    (element as HTMLInputElement).labels?.[0] ??
    (id ? document.querySelector(`label[for="${id}"]`) : null);
  const text = labelled?.textContent ?? element.textContent ?? "";
  return text.replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: frame", () => {
  it("renders nothing while it is closed", () => {
    renderModal({ open: false });
    expect(screen.queryByTestId("awesome-list-import-modal")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders an accessible modal dialog when open", () => {
    renderModal();
    const panel = screen.getByTestId("awesome-list-import-modal");
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
  });

  it("names the dialog after its visible heading", () => {
    renderModal({ locale: "en" });
    expect(dialog().getAttribute("aria-label")).toBe("Import Awesome List");
    expect(dialog().textContent).toContain("Import Awesome List");
  });

  it("gives the close button an accessible name", () => {
    renderModal({ locale: "en" });
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("shows the empty state before anything is pasted", () => {
    renderModal();
    expect(screen.getByTestId("awesome-import-empty")).toBeTruthy();
    expect(screen.getByTestId("awesome-import-empty").textContent).toContain(
      "No repositories to import yet",
    );
  });

  it("keeps the import button disabled in the empty state", () => {
    renderModal();
    expect(confirmButton().disabled).toBe(true);
  });

  it("never renders untrusted content as HTML", () => {
    expect(source()).not.toContain("dangerouslySetInnerHTML");
  });

  it("keeps every colour in a design token", () => {
    expect(source()).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source()).not.toMatch(/rgba?\(/);
  });

  it("renders untrusted descriptions as text nodes", () => {
    renderModal({ withParser: false });
    paste("# T\n\n## S\n- [x](https://github.com/acme/x) - <img src=x onerror=alert(1)>");
    const row = screen.getByTestId("awesome-import-entry-acme/x");
    expect(row.querySelector("img")).toBeNull();
    expect(row.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

// ---------------------------------------------------------------------------
// Fallback parser
// ---------------------------------------------------------------------------

describe("parseAwesomeMarkdownFallback: reading a list", () => {
  it("reads the list title from the first heading", () => {
    expect(parseAwesomeMarkdownFallback(SAMPLE).listTitle).toBe("Awesome Rust");
  });

  it("reads every GitHub link as a repository", () => {
    const result = parseAwesomeMarkdownFallback(SAMPLE);
    expect(result.entries.map((item) => item.fullName)).toEqual([
      "BurntSushi/ripgrep",
      "sharkdp/fd",
      "rust-lang/nom",
    ]);
  });

  it("groups the repositories under their section", () => {
    const result = parseAwesomeMarkdownFallback(SAMPLE);
    expect(result.sectionGroups.map((group) => group.sectionPath)).toEqual([
      "Build Tools",
      "Parsers",
    ]);
    expect(result.sectionGroups[0].count).toBe(2);
  });

  it("keeps the description that follows the link", () => {
    const result = parseAwesomeMarkdownFallback(SAMPLE);
    expect(result.entries[0].description).toBe("Recursive line-oriented search tool");
  });

  it("suggests a tag built from the section name", () => {
    const result = parseAwesomeMarkdownFallback(SAMPLE);
    expect(result.entries[0].suggestedTags).toEqual(["build-tools"]);
    expect(result.sectionGroups[0].suggestedTag).toBe("build-tools");
  });

  it("uses the owner/repo as the title when the link text is empty", () => {
    const result = parseAwesomeMarkdownFallback("- [](https://github.com/acme/widget)");
    expect(result.entries[0].displayTitle).toBe("acme/widget");
  });

  it("ignores links that point somewhere other than GitHub", () => {
    const result = parseAwesomeMarkdownFallback(
      [
        "## Unsafe",
        "- [a](javascript:alert(1))",
        "- [b](data:text/html;base64,PHN2Zz4=)",
        "- [c](file:///etc/passwd)",
        "- [d](https://example.com/owner/repo)",
        "- [e](http://github.com/owner/repo)",
      ].join("\n"),
    );
    expect(result.entries).toEqual([]);
    expect(result.skippedCount).toBe(5);
  });

  it("ignores a GitHub link that has no repository", () => {
    const result = parseAwesomeMarkdownFallback("- [profile](https://github.com/someone)");
    expect(result.entries).toEqual([]);
    expect(result.skippedCount).toBe(1);
  });

  it("counts every link it scanned", () => {
    const result = parseAwesomeMarkdownFallback(SAMPLE);
    expect(result.totalLinksScanned).toBe(3);
    expect(result.validCount).toBe(3);
    expect(result.newCount).toBe(3);
  });

  it("merges a repeated repository instead of listing it twice", () => {
    const result = parseAwesomeMarkdownFallback(
      ["## One", "- [a](https://github.com/acme/alpha)", "## Two", "- [b](https://github.com/acme/alpha)"].join(
        "\n",
      ),
    );
    expect(result.entries).toHaveLength(1);
    expect(result.duplicateMergedCount).toBe(1);
    expect(result.entries[0].sections).toEqual(["One", "Two"]);
  });

  it("truncates a document that is over the byte limit", () => {
    const huge = [
      "## Big",
      ...[0, 1, 2].map(
        (index) => `- [r${index}](https://github.com/owner/r${index}) - ${"x".repeat(200_000)}`,
      ),
    ].join("\n");
    const result = parseAwesomeMarkdownFallback(huge);
    expect(result.truncated).toBe(true);
    expect(result.truncatedReason).toBe("bytes");
  });

  it("truncates a list that has more entries than the limit", () => {
    const many = ["## Many"]
      .concat(
        Array.from(
          { length: AWESOME_IMPORT_MAX_ENTRIES + 5 },
          (_, index) => `- [r${index}](https://github.com/owner/r${index})`,
        ),
      )
      .join("\n");
    const result = parseAwesomeMarkdownFallback(many);
    expect(result.entries).toHaveLength(AWESOME_IMPORT_MAX_ENTRIES);
    expect(result.truncated).toBe(true);
    expect(result.truncatedReason).toBe("entries");
  });

  it("puts entries that appear before any heading into a general section", () => {
    const result = parseAwesomeMarkdownFallback("- [x](https://github.com/acme/x)");
    expect(result.entries[0].sections).toEqual(["General"]);
  });
});

// ---------------------------------------------------------------------------
// Pasting into the dialog
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: pasting Markdown", () => {
  it("parses the pasted Markdown with the built-in parser", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    expect(screen.getAllByTestId(/^awesome-import-entry-/)).toHaveLength(3);
    expect(screen.getByTestId("awesome-import-stat-found").textContent).toContain("3");
  });

  it("shows the statistics of the parsed list", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    expect(screen.getByTestId("awesome-import-stat-new").textContent).toContain("3");
    expect(screen.getByTestId("awesome-import-stat-starred").textContent).toContain("0");
    expect(screen.getByTestId("awesome-import-stat-merged").textContent).toContain("0");
    expect(screen.getByTestId("awesome-import-stat-skipped").textContent).toContain("0");
  });

  it("shows the title of the list", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    expect(dialog().textContent).toContain("Awesome Rust");
  });

  it("uses an injected parser instead of the built-in one", () => {
    const { onParseMarkdown } = renderModal({
      preview: preview({ entries: [entry({ fullName: "acme/injected" })], listTitle: "Injected" }),
    });
    paste(SAMPLE);
    expect(onParseMarkdown).toHaveBeenCalledWith(SAMPLE);
    expect(screen.getByTestId("awesome-import-entry-acme/injected")).toBeTruthy();
    expect(screen.queryByTestId("awesome-import-entry-BurntSushi/ripgrep")).toBeNull();
  });

  it("shows the summary text of an injected preview", () => {
    renderModal({ preview: preview({ summaryText: "Three repositories, one section." }) });
    paste(SAMPLE);
    expect(screen.getByTestId("awesome-import-summary").textContent).toContain(
      "Three repositories, one section.",
    );
  });

  it("survives a parser that throws", () => {
    const onParseMarkdown = vi.fn(() => {
      throw new Error("boom");
    });
    render(
      <AwesomeListImportModal
        open
        locale="en"
        onParseMarkdown={onParseMarkdown}
        onImport={() => undefined}
        onClose={() => undefined}
      />,
    );
    paste(SAMPLE);
    expect(screen.getByTestId("awesome-import-notice").textContent).toContain(
      "could not be parsed",
    );
    expect(confirmButton().disabled).toBe(true);
  });

  it("empties the list when the text is cleared", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    paste("");
    expect(screen.queryAllByTestId(/^awesome-import-entry-/)).toHaveLength(0);
    expect(screen.getByTestId("awesome-import-empty")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Section filter
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: section filter", () => {
  it("shows one chip per section with the number of repositories", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    expect(screen.getByTestId("awesome-import-section-Build Tools").textContent).toContain("2");
    expect(screen.getByTestId("awesome-import-section-Parsers").textContent).toContain("1");
  });

  it("marks the active chip with aria-pressed", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    const chip = screen.getByTestId("awesome-import-section-Parsers");
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(chip);
    expect(screen.getByTestId("awesome-import-section-Parsers").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("filters the list down to the chosen section", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    fireEvent.click(screen.getByTestId("awesome-import-section-Parsers"));
    expect(listRows()).toHaveLength(1);
    expect(screen.getByTestId("awesome-import-entry-rust-lang/nom")).toBeTruthy();
  });

  it("restores every repository with the all chip", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    fireEvent.click(screen.getByTestId("awesome-import-section-Parsers"));
    fireEvent.click(screen.getByTestId("awesome-import-section-all"));
    expect(listRows()).toHaveLength(3);
  });

  it("clears the filter when the active chip is clicked again", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    const chip = screen.getByTestId("awesome-import-section-Parsers");
    fireEvent.click(chip);
    fireEvent.click(chip);
    expect(listRows()).toHaveLength(3);
  });

  it("keeps the all chip pressed while no section is active", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    expect(screen.getByTestId("awesome-import-section-all").getAttribute("aria-pressed")).toBe("true");
  });
});

// ---------------------------------------------------------------------------
// Hiding repositories that are already starred
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: hiding starred repositories", () => {
  const starred = preview({
    entries: [
      entry({ fullName: "acme/fresh" }),
      entry({ fullName: "acme/old", alreadyStarred: true }),
    ],
    alreadyStarredCount: 1,
    newCount: 1,
  });

  it("shows the starred badge on a repository that is already starred", () => {
    renderModal({ preview: starred });
    paste(SAMPLE);
    expect(screen.getByTestId("awesome-import-starred-acme/old")).toBeTruthy();
  });

  it("keeps the starred repositories visible by default", () => {
    renderModal({ preview: starred });
    paste(SAMPLE);
    expect(listRows()).toHaveLength(2);
  });

  it("hides the starred repositories when the box is ticked", () => {
    renderModal({ preview: starred });
    paste(SAMPLE);
    fireEvent.click(screen.getByTestId("awesome-import-hide-starred"));
    expect(listRows()).toHaveLength(1);
    expect(screen.queryByTestId("awesome-import-entry-acme/old")).toBeNull();
  });

  it("shows them again when the box is unticked", () => {
    renderModal({ preview: starred });
    paste(SAMPLE);
    const box = screen.getByTestId("awesome-import-hide-starred");
    fireEvent.click(box);
    fireEvent.click(box);
    expect(listRows()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: selection", () => {
  it("pre-selects the repositories that are not starred yet", () => {
    renderModal({
      preview: preview({
        entries: [
          entry({ fullName: "acme/fresh" }),
          entry({ fullName: "acme/old", alreadyStarred: true }),
        ],
        alreadyStarredCount: 1,
        newCount: 1,
      }),
    });
    paste(SAMPLE);
    expect(selectedCount()).toContain("1");
  });

  it("toggles one repository with its own checkbox", () => {
    renderModal({ preview: preview({ entries: [entry({ fullName: "acme/widget" })] }) });
    paste(SAMPLE);
    const box = within(screen.getByTestId("awesome-import-entry-acme/widget")).getByRole("checkbox");
    fireEvent.click(box);
    expect(selectedCount()).toContain("0");
    fireEvent.click(box);
    expect(selectedCount()).toContain("1");
  });

  it("selects every repository with the select all button", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    fireEvent.click(screen.getByTestId("awesome-import-clear-all"));
    fireEvent.click(screen.getByTestId("awesome-import-select-all"));
    expect(selectedCount()).toContain("3");
  });

  it("clears the selection with the clear all button", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    fireEvent.click(screen.getByTestId("awesome-import-clear-all"));
    expect(selectedCount()).toContain("0");
  });

  it("selects only the visible repositories when a section is active", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    fireEvent.click(screen.getByTestId("awesome-import-clear-all"));
    fireEvent.click(screen.getByTestId("awesome-import-section-Parsers"));
    fireEvent.click(screen.getByTestId("awesome-import-select-all"));
    expect(selectedCount()).toContain("1");
  });

  it("disables the import button when nothing is selected", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    fireEvent.click(screen.getByTestId("awesome-import-clear-all"));
    expect(confirmButton().disabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Importing
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: importing", () => {
  it("passes the selected repositories and the tag switch to onImport", async () => {
    const { onImport } = renderModal({
      preview: preview({
        entries: [entry({ fullName: "acme/one" }), entry({ fullName: "acme/two" })],
      }),
    });
    paste(SAMPLE);
    await act(async () => {
      fireEvent.click(confirmButton());
    });
    expect(onImport).toHaveBeenCalledTimes(1);
    const [selected, tags] = onImport.mock.calls[0] as [AwesomeImportModalEntry[], boolean];
    expect(selected.map((item) => item.fullName)).toEqual(["acme/one", "acme/two"]);
    expect(tags).toBe(true);
  });

  it("applies the suggested tags by default", () => {
    renderModal();
    paste(SAMPLE);
    expect((screen.getByTestId("awesome-import-apply-tags") as HTMLInputElement).checked).toBe(true);
  });

  it("passes the tag switch as false when it is turned off", async () => {
    const { onImport } = renderModal();
    paste(SAMPLE);
    fireEvent.click(screen.getByTestId("awesome-import-apply-tags"));
    await act(async () => {
      fireEvent.click(confirmButton());
    });
    expect((onImport.mock.calls[0] as [unknown, boolean])[1]).toBe(false);
  });

  it("closes the dialog after the import", async () => {
    const { onClose } = renderModal();
    paste(SAMPLE);
    await act(async () => {
      fireEvent.click(confirmButton());
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("waits for an asynchronous import before it closes", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onClose = vi.fn();
    render(
      <AwesomeListImportModal
        open
        locale="en"
        onImport={() => gate}
        onClose={onClose}
      />,
    );
    paste(SAMPLE);
    await act(async () => {
      fireEvent.click(confirmButton());
    });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      release();
      await gate;
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open and explains a failed import", async () => {
    const onClose = vi.fn();
    render(
      <AwesomeListImportModal
        open
        locale="en"
        onImport={() => Promise.reject(new Error("nope"))}
        onClose={onClose}
      />,
    );
    paste(SAMPLE);
    await act(async () => {
      fireEvent.click(confirmButton());
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("awesome-import-notice").textContent).toContain("import failed");
  });
});

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: files", () => {
  it("reads a Markdown file and parses it", async () => {
    renderModal({ withParser: false });
    await pickFile("awesome.md", SAMPLE);
    expect(screen.getAllByTestId(/^awesome-import-entry-/)).toHaveLength(3);
  });

  it("shows the name of the file it read", async () => {
    renderModal({ withParser: false });
    await pickFile("awesome-rust.md", SAMPLE);
    expect(screen.getByTestId("awesome-import-notice").textContent).toContain("awesome-rust.md");
  });

  it("refuses a file that is over the byte limit", async () => {
    renderModal({ withParser: false });
    const tooBig = new File([new Uint8Array(AWESOME_IMPORT_MAX_BYTES + 1)], "big.md");
    await pickFile("big.md", tooBig);
    expect(screen.getByTestId("awesome-import-notice").textContent).toContain("512 KiB");
    expect(screen.queryAllByTestId(/^awesome-import-entry-/)).toHaveLength(0);
  });

  it("accepts a file that is exactly at the byte limit", async () => {
    renderModal({ withParser: false });
    const exact = new File([new Uint8Array(AWESOME_IMPORT_MAX_BYTES)], "exact.md");
    await pickFile("exact.md", exact);
    const notice = screen.getByTestId("awesome-import-notice").textContent ?? "";
    expect(notice).toContain("Read exact.md");
    expect(notice).not.toContain("over the 512 KiB limit");
  });

  it("runs the injected parser on the file content", async () => {
    const { onParseMarkdown } = renderModal();
    await pickFile("awesome.md", SAMPLE);
    expect(onParseMarkdown).toHaveBeenCalledWith(SAMPLE);
  });
});

// ---------------------------------------------------------------------------
// Truncation
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: truncation", () => {
  it("warns when the parser had to cut the list short", () => {
    renderModal({
      preview: preview({ truncated: true, truncatedReason: "entries" }),
    });
    paste(SAMPLE);
    expect(screen.getByTestId("awesome-import-truncated").textContent).toContain("too many");
  });

  it("warns about the byte limit in the other case", () => {
    renderModal({ preview: preview({ truncated: true, truncatedReason: "bytes" }) });
    paste(SAMPLE);
    expect(screen.getByTestId("awesome-import-truncated").textContent).toContain("512 KiB");
  });

  it("shows no truncation notice for a complete list", () => {
    renderModal({ preview: preview() });
    paste(SAMPLE);
    expect(screen.queryByTestId("awesome-import-truncated")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The five languages
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: the five languages", () => {
  const cases = [
    { locale: "zh-TW", title: "匯入 Awesome List" },
    { locale: "zh-CN", title: "导入 Awesome List" },
    { locale: "en", title: "Import Awesome List" },
    { locale: "ja", title: "Awesome List をインポート" },
    { locale: "ko", title: "Awesome List 가져오기" },
  ] as const;

  for (const { locale, title } of cases) {
    it(`renders the dialog in ${locale}`, () => {
      renderModal({ locale });
      expect(dialog().getAttribute("aria-label")).toBe(title);
      expect(dialog().textContent).toContain(title);
    });

    it(`keeps every placeholder filled in ${locale}`, () => {
      renderModal({ locale, withParser: false });
      paste(SAMPLE);
      expect(dialog().textContent).not.toContain("{count}");
      expect(dialog().textContent).not.toContain("{name}");
      expect(dialog().textContent).not.toContain("{repo}");
    });
  }

  it("falls back to English for an unknown locale", () => {
    renderModal({ locale: "fr-FR" });
    expect(dialog().getAttribute("aria-label")).toBe("Import Awesome List");
  });

  it("falls back to English when no locale is given", () => {
    render(
      <AwesomeListImportModal open onImport={() => undefined} onClose={() => undefined} />,
    );
    expect(dialog().getAttribute("aria-label")).toBe("Import Awesome List");
  });

  it("keeps the same keys in every language", () => {
    const locales = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
    const keysPerLocale = locales.map((locale) =>
      Object.keys(AWESOME_IMPORT_COPY[locale]).sort(),
    );
    for (const keys of keysPerLocale) {
      expect(keys).toEqual(keysPerLocale[0]);
      expect(keys.length).toBeGreaterThan(20);
    }
  });

  it("keeps the same placeholders in every language", () => {
    const locales = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
    const placeholders = (value: string) =>
      [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    const reference = AWESOME_IMPORT_COPY.en;
    for (const locale of locales) {
      const dictionary = AWESOME_IMPORT_COPY[locale];
      for (const key of Object.keys(reference) as (keyof typeof reference)[]) {
        expect(placeholders(dictionary[key]), `${locale}.${key}`).toEqual(
          placeholders(reference[key]),
        );
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Accessibility and safety
// ---------------------------------------------------------------------------

describe("AwesomeListImportModal: accessibility and safety", () => {
  it("keeps every aria-label inside its visible label (WCAG 2.5.3)", () => {
    renderModal({ preview: preview({ entries: [entry({ fullName: "acme/widget" })] }) });
    paste(SAMPLE);
    const offenders: string[] = [];
    document
      .querySelectorAll('[role="dialog"], button, input, textarea, select, a')
      .forEach((element) => {
        const label = element.getAttribute("aria-label");
        if (!label) return;
        const text = visibleText(element);
        if (!text) return;
        if (!label.includes(text)) offenders.push(`${label} does not contain "${text}"`);
      });
    expect(offenders).toEqual([]);
  });

  it("closes on Escape", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on the close button", () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("links every repository to https://github.com", () => {
    renderModal({ preview: preview({ entries: [entry({ fullName: "acme/widget" })] }) });
    paste(SAMPLE);
    const link = screen.getByRole("link", { name: "Widget" });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/widget");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("never links to another host", () => {
    renderModal({
      preview: preview({
        entries: [entry({ fullName: "acme/widget", url: "https://evil.example/acme/widget" })],
      }),
    });
    paste(SAMPLE);
    const hrefs = [...document.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "");
    expect(hrefs.every((href) => href.startsWith("https://github.com/"))).toBe(true);
  });

  it("lets the panel shrink on a narrow screen", () => {
    renderModal();
    const panel = screen.getByTestId("awesome-list-import-modal");
    expect(panel.className).toContain("w-full");
    expect(panel.className).toContain("max-w-");
    expect(panel.getAttribute("style") ?? "").not.toMatch(/width:\s*\d+px/);
  });

  it("keeps the section chips wrapped instead of scrolled sideways", () => {
    renderModal({ withParser: false });
    paste(SAMPLE);
    const chips = screen.getByTestId("awesome-import-sections");
    expect(chips.className).toContain("flex-wrap");
  });
});
