// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLibraryDataExport,
  formatLibraryDataExport,
  LIBRARY_DATA_CSV_BOM,
  LIBRARY_DATA_FIELDS,
  LIBRARY_DATA_PRESETS,
  libraryDataFilename,
  libraryDataLabels,
  type LibraryDataField,
  type LibraryDataFormat,
  type LibraryDataOptions,
  type LibraryDataRecord,
} from "@asterism/core";
import {
  LIBRARY_DATA_PREVIEW_LINES,
  LIBRARY_DATA_STRINGS,
  LibraryDataExportModal,
  type LibraryDataExportModalProps,
} from "../src/components/LibraryDataExportModal";
import * as download from "../src/lib/download";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const SOURCE = readFileSync(resolve(__dirname, "../src/components/LibraryDataExportModal.tsx"), "utf8");

const RECORDS: LibraryDataRecord[] = [
  {
    fullName: "facebook/react",
    description: "UI library, for the web",
    language: "JavaScript",
    topics: ["ui"],
    license: "MIT",
    stars: 240_000,
    note: "my private thought",
  },
  { fullName: "vitejs/vite", description: "=1+1", note: "  " },
];
const file = (format: LibraryDataFormat, options?: LibraryDataOptions) =>
  formatLibraryDataExport(buildLibraryDataExport(RECORDS, options), format);

const onClose = vi.fn();
const show = (props: Partial<LibraryDataExportModalProps> = {}) =>
  render(<LibraryDataExportModal open locale="en" records={RECORDS} onClose={onClose} {...props} />);
const get = <Element extends HTMLElement>(name: string) => screen.getByTestId<Element>(`library-data-${name}`);
const click = (name: string) => fireEvent.click(get(name));
const field = (name: LibraryDataField) => get<HTMLInputElement>(`field-${name}`);
const checkedFields = () => LIBRARY_DATA_FIELDS.filter((name) => field(name).checked);
const tab = (name: string) => screen.getByRole("tab", { name });
const preview = () => get("preview").textContent!;
const header = () => preview().split("\n")[0];
const status = () => get("status").textContent;
const summary = () => within(get("summary")).getAllByRole("listitem").map((item) => item.textContent);
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

/** The rules of axe that can be checked without a layout; the browser run covers the rest. */
function expectAccessible() {
  const dialog = screen.getByRole("dialog");
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  const ids = [...dialog.querySelectorAll("[id]")].map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const attribute of ["aria-labelledby", "aria-describedby"]) {
    for (const element of [dialog, ...dialog.querySelectorAll(`[${attribute}]`)]) {
      for (const id of element.getAttribute(attribute)?.split(" ") ?? []) {
        expect(document.getElementById(id)?.textContent, id).toBeTruthy();
      }
    }
  }
  for (const button of within(dialog).getAllByRole("button")) {
    expect((button.getAttribute("aria-label") ?? button.textContent)!.trim()).not.toBe("");
    // Speech input: a button with visible text is named by that text.
    if (button.textContent) expect(button.hasAttribute("aria-label")).toBe(false);
  }
  for (const box of dialog.querySelectorAll("input")) expect(box.labels![0]!.textContent!.trim()).not.toBe("");
  for (const icon of dialog.querySelectorAll("svg")) expect(icon.getAttribute("aria-hidden")).toBe("true");
}

const setClipboard = (value: unknown) =>
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });
let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn().mockResolvedValue(undefined);
  setClipboard({ writeText });
});
afterEach(() => {
  cleanup();
  onClose.mockReset();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("library data export dialog", () => {
  it("is a named modal dialog that renders nothing while closed", () => {
    const { rerender } = show({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<LibraryDataExportModal open locale="en" records={RECORDS} onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Export library data" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expectAccessible();
  });

  it("closes from Escape, the button and the backdrop", () => {
    show();
    press("Escape");
    fireEvent.click(screen.getByRole("button", { name: "Close library data export" }));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("previews the CSV file and counts rows and columns", () => {
    show();
    expect(preview()).toBe(file("csv").trimEnd().replaceAll("\r\n", "\n"));
    expect(preview()).toContain('"UI library, for the web"');
    expect(preview()).toContain(",'=1+1,");
    expect(summary()).toEqual(["2 repositories, 12 columns."]);
  });

  it("switches formats by click and with the arrow, Home and End keys", () => {
    show();
    expect(screen.getByRole("tablist", { name: "File format" })).toBeTruthy();
    fireEvent.click(tab("JSON"));
    expect(preview()).toBe(file("json").trimEnd());
    tab("JSON").focus();
    for (const [key, name] of [
      ["ArrowRight", "CSV"],
      ["ArrowLeft", "JSON"],
      ["Home", "CSV"],
      ["End", "JSON"],
    ]) {
      press(key!);
      expect(document.activeElement).toBe(tab(name!));
      expect(tab(name!).getAttribute("aria-selected")).toBe("true");
      expect(screen.getAllByRole("tab").filter((item) => item.tabIndex === 0)).toEqual([tab(name!)]);
      expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(tab(name!).id);
      expect(preview().startsWith(name === "CSV" ? "fullName," : "{")).toBe(true);
    }
  });
});

describe("fields", () => {
  it("adds and removes a column, in a fixed order", () => {
    show();
    expect(screen.getByRole("group", { name: "Fields" })).toBeTruthy();
    expect(checkedFields()).toEqual([...LIBRARY_DATA_FIELDS]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Description" }));
    expect(header()).toBe(LIBRARY_DATA_FIELDS.filter((name) => name !== "description").join(","));
    expect(summary()[0]).toBe("2 repositories, 11 columns.");
    fireEvent.click(field("description"));
    expect(header()).toBe(LIBRARY_DATA_FIELDS.join(","));
  });

  it("always keeps the name", () => {
    show();
    expect(field("fullName").disabled).toBe(true);
    for (const name of LIBRARY_DATA_FIELDS.slice(1)) fireEvent.click(field(name));
    expect(checkedFields()).toEqual(["fullName"]);
    expect(preview()).toBe("fullName\nfacebook/react\nvitejs/vite");
  });

  it("applies presets and shows which one is active", () => {
    show();
    const pressed = () =>
      within(screen.getByRole("group", { name: "Field presets" }))
        .getAllByRole("button")
        .filter((button) => button.getAttribute("aria-pressed") === "true")
        .map((button) => button.textContent);
    expect(pressed()).toEqual(["All fields"]);
    fireEvent.click(screen.getByRole("button", { name: "Metrics" }));
    expect(pressed()).toEqual(["Metrics"]);
    expect(checkedFields()).toEqual([...LIBRARY_DATA_PRESETS.metrics]);
    expect(header()).toBe(LIBRARY_DATA_PRESETS.metrics.join(","));
    click("field-forks");
    expect(pressed()).toEqual([]);
    click("field-forks");
    expect(pressed()).toEqual(["Metrics"]);
    click("preset-essentials");
    expect(checkedFields()).toEqual([...LIBRARY_DATA_PRESETS.essentials]);
  });
});

describe("personal notes", () => {
  it("stay out until the reader turns them on, with a warning next to the switch", () => {
    show();
    const notes = screen.getByRole<HTMLInputElement>("checkbox", { name: "Include personal notes" });
    expect(notes.checked).toBe(false);
    const description = notes
      .getAttribute("aria-describedby")!
      .split(" ")
      .map((id) => document.getElementById(id)!.textContent);
    expect(description).toEqual([LIBRARY_DATA_STRINGS.en.notesWarning, "This view has 1 note."]);
    for (const name of ["CSV", "JSON"]) {
      fireEvent.click(tab(name));
      expect(preview()).not.toMatch(/note|private thought/);
    }

    fireEvent.click(notes);
    expect(preview()).toContain('"note": "my private thought"');
    expect(summary()).toEqual(["2 repositories, 13 columns.", "The file contains 1 personal note."]);
    // No preset turns them on or off.
    click("preset-metrics");
    expect(notes.checked).toBe(true);
    fireEvent.click(notes);
    expect(preview()).not.toContain("private thought");
  });

  it("are off again when the dialog opens the next time", () => {
    const { rerender } = show();
    click("notes");
    for (const open of [false, true]) {
      rerender(<LibraryDataExportModal open={open} locale="en" records={RECORDS} onClose={onClose} />);
    }
    expect(get<HTMLInputElement>("notes").checked).toBe(false);
    expect(preview()).not.toContain("private thought");
  });
});

describe("copy and download", () => {
  it("copies what is on screen and forgets the message with the next change", async () => {
    show();
    click("preset-metrics");
    click("notes");
    for (const [name, format] of [
      ["CSV", "csv"],
      ["JSON", "json"],
    ] as const) {
      fireEvent.click(tab(name));
      expect(status()).toBe("");
      fireEvent.click(screen.getByRole("button", { name: `Copy ${name}` }));
      await waitFor(() => expect(status()).toBe("Copied to the clipboard."));
      expect(writeText).toHaveBeenLastCalledWith(
        file(format, { fields: LIBRARY_DATA_PRESETS.metrics, includeNotes: true }),
      );
    }
    click("field-stars");
    expect(status()).toBe("");
  });

  it("says when copying failed, also without a clipboard, and keeps the message", async () => {
    vi.useFakeTimers();
    writeText.mockRejectedValue(new Error("denied"));
    show();
    click("copy");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(status()).toContain("Could not copy.");
    cleanup();
    setClipboard(undefined);
    show();
    click("copy");
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(status()).toContain("Could not copy.");
  });

  it("downloads each format under a dated name, and marks the CSV as UTF-8", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    show();
    for (const [name, format, mimeType, mark] of [
      ["CSV", "csv", "text/csv", LIBRARY_DATA_CSV_BOM],
      ["JSON", "json", "application/json", ""],
    ] as const) {
      fireEvent.click(tab(name));
      const names = [libraryDataFilename(format, new Date())];
      fireEvent.click(screen.getByRole("button", { name: `Download ${name}` }));
      names.push(libraryDataFilename(format, new Date()));
      const { filename, ...rest } = save.mock.lastCall![0];
      expect(names).toContain(filename);
      expect(filename).toMatch(new RegExp(`^asterism-stars-\\d{8}\\.${format}$`));
      expect(rest).toEqual({ content: mark + file(format), mimeType: `${mimeType};charset=utf-8` });
      expect(status()).toBe(`Downloaded ${filename}.`);
    }
  });

  it("previews the start of a long file but copies all of it", async () => {
    const records = Array.from({ length: 600 }, (_, i) => ({ fullName: `a/p${i}` }));
    show({ records });
    expect(preview().split("\n")).toHaveLength(LIBRARY_DATA_PREVIEW_LINES);
    expect(get("cut").textContent).toContain(`first ${LIBRARY_DATA_PREVIEW_LINES} of 601 lines`);
    click("copy");
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(formatLibraryDataExport(buildLibraryDataExport(records), "csv")),
    );
  });
});

describe("safety and languages", () => {
  it("stays calm without projects and offers nothing to export", () => {
    for (const records of [[], [{ fullName: "not a repository" }]]) {
      show({ records });
      expect(get("empty").textContent).toBe(LIBRARY_DATA_STRINGS.en.empty);
      expect(screen.queryByRole("tablist")).toBeNull();
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(screen.queryByRole("alert")).toBeNull();
      expectAccessible();
      cleanup();
    }
  });

  it("shows hostile text as text", () => {
    show({ records: [{ fullName: "a/b", description: "<img src=x onerror=alert(1)>" }] });
    expect(screen.getByRole("dialog").querySelector("img")).toBeNull();
    expect(preview()).toContain("<img src=x onerror=alert(1)>");
    expect(SOURCE).not.toContain("dangerouslySetInnerHTML");
  });

  it("takes every color from the design tokens", () => {
    expect(SOURCE).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i);
  });

  it("speaks five languages, English for any other, and never translates the file", () => {
    const text = (locale: string) => {
      const { unmount } = show({ locale });
      expectAccessible();
      const dialog = screen.getByRole("dialog");
      const result = { lang: dialog.parentElement!.lang, text: dialog.textContent, file: preview() };
      unmount();
      return result;
    };
    const keys = Object.keys(LIBRARY_DATA_STRINGS.en).sort();
    const seen = LOCALES.map((locale) => {
      expect(Object.keys(LIBRARY_DATA_STRINGS[locale]).sort()).toEqual(keys);
      const result = text(locale);
      expect(result.lang).toBe(locale);
      expect(result.text).toContain(libraryDataLabels(locale).title);
      return result;
    });
    expect(new Set(seen.map((item) => item.text)).size).toBe(LOCALES.length);
    expect(new Set(seen.map((item) => item.file)).size).toBe(1);
    expect(text("fr")).toEqual(seen[2]);
  });
});
