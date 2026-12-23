// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BOOKMARK_IMPORT_LOCALES,
  BOOKMARK_IMPORT_MAX_BYTES,
  BOOKMARK_IMPORT_STRINGS,
  BookmarkImportModal,
  resolveBookmarkImportLocale,
  type BookmarkImportModalProps,
  type BookmarkImportPreviewResult,
  type BookmarkImportPreviewSuccess,
  type BookmarkImportRepoView,
} from "../src/components/BookmarkImportModal";

afterEach(cleanup);

const EN = BOOKMARK_IMPORT_STRINGS.en;
const HTML = '<DL><DT><A HREF="https://github.com/acme/widget">Widget</A></DL>';

function repo(fullName: string, overrides: Partial<BookmarkImportRepoView> = {}): BookmarkImportRepoView {
  return {
    fullName,
    normalizedUrl: `https://github.com/${fullName}`,
    folderPath: [],
    suggestedTags: [],
    ...overrides,
  };
}

const WIDGET = repo("acme/widget", {
  bookmarkTitle: "Widget kit",
  folderPath: ["Dev", "React"],
  suggestedTags: ["dev", "react"],
});
const OWNED = repo("acme/owned", { folderPath: ["Dev"], suggestedTags: ["dev"], alreadyOwned: true });
const MODEL = repo("lab/model", { folderPath: ["AI"], suggestedTags: ["ai"] });
const LOOSE = repo("solo/loose");

function success(
  repos: readonly BookmarkImportRepoView[] = [WIDGET, OWNED, MODEL, LOOSE],
  overrides: Partial<BookmarkImportPreviewSuccess> = {},
): BookmarkImportPreviewSuccess {
  return {
    ok: true,
    repos,
    stats: {
      totalLinksScanned: 1234,
      githubReposFound: 41,
      newCount: 32,
      alreadyOwnedCount: 9,
      duplicateLinksMerged: 7,
      nonGitHubLinksSkipped: 1186,
      truncated: false,
    },
    folderGroups: [
      { folder: "Dev", count: 2 },
      { folder: "AI", count: 1 },
    ],
    ...overrides,
  };
}

function setup(result: BookmarkImportPreviewResult = success(), props: Partial<BookmarkImportModalProps> = {}) {
  const onParseHtml = vi.fn((_html: string) => result);
  const onConfirmImport = vi.fn<BookmarkImportModalProps["onConfirmImport"]>();
  const onClose = vi.fn();
  const all = { open: true, locale: "en", onParseHtml, onConfirmImport, onClose, ...props };
  const view = render(<BookmarkImportModal {...all} />);
  return {
    onParseHtml,
    onConfirmImport,
    onClose,
    update: (next: Partial<BookmarkImportModalProps>) =>
      view.rerender(<BookmarkImportModal {...all} {...next} />),
  };
}

const byId = (id: string) => screen.getByTestId(`bookmark-import-${id}`);
const maybe = (id: string) => screen.queryByTestId(`bookmark-import-${id}`);
const button = (id: string) => byId(id) as HTMLButtonElement;

/** Returns false when the modal handled the paste itself. */
const paste = (text = HTML) =>
  fireEvent.paste(byId("paste"), { clipboardData: { getData: () => text } });

const upload = (file: File) => fireEvent.change(byId("file"), { target: { files: [file] } });
const htmlFile = (name = "bookmarks.html", content = HTML) => new File([content], name, { type: "text/html" });

const rowNames = () =>
  screen.getAllByTestId("bookmark-import-row").map((row) => row.getAttribute("data-repo"));
const checkbox = (name: string, strings = EN) =>
  screen.getByRole("checkbox", { name: strings.selectRepo(name) }) as HTMLInputElement;
const checkedNames = () =>
  screen
    .getAllByTestId("bookmark-import-row")
    .filter((row) => within(row).getByRole<HTMLInputElement>("checkbox").checked)
    .map((row) => row.getAttribute("data-repo"));
const chip = (label: string) =>
  screen.getAllByTestId("bookmark-import-folder").find((el) => el.title === label) as HTMLButtonElement;

describe("BookmarkImportModal: dialog", () => {
  it("renders nothing while closed", () => {
    setup(success(), { open: false });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("is a modal dialog with a name and a description", () => {
    setup();
    const dialog = screen.getByRole("dialog", { name: EN.title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const description = document.getElementById(dialog.getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toBe(EN.subtitle);
  });

  it("takes focus on open and gives it back on close", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { update } = setup();
    expect(byId("dialog").contains(document.activeElement)).toBe(true);
    update({ open: false });
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("closes on Escape", () => {
    const { onClose } = setup();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the close and cancel buttons", () => {
    const { onClose } = setup();
    fireEvent.click(byId("close"));
    fireEvent.click(byId("cancel"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes on a backdrop click, but not when a drag from inside ends there", () => {
    const { onClose } = setup();
    fireEvent.mouseDown(byId("paste"));
    fireEvent.click(byId("backdrop"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(byId("backdrop"));
    fireEvent.click(byId("backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("starts from a clean slate when reopened", () => {
    const { update } = setup();
    paste();
    expect(maybe("preview")).not.toBeNull();
    update({ open: false });
    update({ open: true });
    expect(maybe("preview")).toBeNull();
  });
});

describe("BookmarkImportModal: input", () => {
  it("previews pasted HTML at once, unchanged", () => {
    const { onParseHtml } = setup();
    paste(`  ${HTML}\n`);
    expect(onParseHtml).toHaveBeenCalledExactlyOnceWith(`  ${HTML}\n`);
    expect(byId("source").textContent).toBe(EN.pastedSource);
  });

  it("previews typed HTML from the button, which needs some text", () => {
    const { onParseHtml } = setup();
    expect(button("parse").disabled).toBe(true);
    fireEvent.change(byId("paste"), { target: { value: HTML } });
    expect(onParseHtml).not.toHaveBeenCalled();
    fireEvent.click(byId("parse"));
    expect(onParseHtml).toHaveBeenCalledExactlyOnceWith(HTML);
    expect(maybe("preview")).not.toBeNull();
  });

  it.each(["bookmarks.html", "Bookmarks.HTM"])("reads the chosen file %s", async (name) => {
    const { onParseHtml } = setup();
    upload(htmlFile(name));
    await screen.findByTestId("bookmark-import-preview");
    expect(onParseHtml).toHaveBeenCalledExactlyOnceWith(HTML);
    expect(byId("source").textContent).toBe(name);
  });

  it("opens the file picker from its button and only offers HTML files", () => {
    setup();
    const input = byId("file") as HTMLInputElement;
    const click = vi.spyOn(input, "click");
    fireEvent.click(byId("choose"));
    expect(click).toHaveBeenCalledTimes(1);
    expect(input.accept).toContain(".html");
    expect(input.accept).toContain(".htm");
  });

  it("reads a dropped file and keeps the browser from opening it", async () => {
    setup();
    const allowed = fireEvent.drop(byId("dropzone"), { dataTransfer: { files: [htmlFile()] } });
    expect(allowed).toBe(false);
    await screen.findByTestId("bookmark-import-preview");
  });

  it("highlights the drop zone during a drag", () => {
    setup();
    fireEvent.dragOver(byId("dropzone"));
    expect(byId("dropzone").getAttribute("data-dragging")).toBe("true");
    fireEvent.dragLeave(byId("backdrop"));
    expect(byId("dropzone").getAttribute("data-dragging")).toBe("false");
  });

  it("refuses a file over 10 MiB without reading it", () => {
    const { onParseHtml } = setup();
    const file = htmlFile();
    Object.defineProperty(file, "size", { value: BOOKMARK_IMPORT_MAX_BYTES + 1 });
    const read = vi.spyOn(file, "text");
    upload(file);
    expect(byId("error").textContent).toBe(EN.errors.too_large);
    expect(read).not.toHaveBeenCalled();
    expect(onParseHtml).not.toHaveBeenCalled();
  });

  it("accepts a file of exactly 10 MiB", async () => {
    setup();
    const file = htmlFile();
    Object.defineProperty(file, "size", { value: BOOKMARK_IMPORT_MAX_BYTES });
    upload(file);
    await screen.findByTestId("bookmark-import-preview");
  });

  it("measures pasted text in bytes and keeps an oversized paste out of the field", () => {
    const { onParseHtml } = setup();
    // Under the limit in characters, over it in UTF-8 bytes.
    expect(paste("書".repeat(BOOKMARK_IMPORT_MAX_BYTES / 3 + 1))).toBe(false);
    expect(byId("error").textContent).toBe(EN.errors.too_large);
    expect(onParseHtml).not.toHaveBeenCalled();
  });

  it("refuses other file types", () => {
    const { onParseHtml } = setup();
    upload(new File(["{}"], "bookmarks.json"));
    expect(byId("error").textContent).toBe(EN.errors.wrong_type);
    expect(onParseHtml).not.toHaveBeenCalled();
  });

  it("reports a file that cannot be read", async () => {
    setup();
    const file = htmlFile();
    vi.spyOn(file, "text").mockRejectedValue(new Error("gone"));
    upload(file);
    expect((await screen.findByRole("alert")).textContent).toBe(EN.errors.read_failed);
  });

  it("ignores a slow file once a newer source was chosen", async () => {
    const { onParseHtml } = setup();
    let finish: (html: string) => void = () => {};
    const slow = htmlFile("slow.html");
    vi.spyOn(slow, "text").mockReturnValue(new Promise((resolve) => (finish = resolve)));
    upload(slow);
    expect(byId("status").textContent).toBe(EN.reading);
    paste();
    await act(async () => finish("late"));
    expect(onParseHtml).toHaveBeenCalledExactlyOnceWith(HTML);
    expect(byId("source").textContent).toBe(EN.pastedSource);
  });
});

describe("BookmarkImportModal: errors", () => {
  it.each(["too_large", "empty_input", "no_github_repos"] as const)(
    "explains %s in its own words instead of the raw message",
    (code) => {
      setup({ ok: false, code, message: "RAW_ENGINE_MESSAGE" });
      paste();
      expect(screen.getByRole("alert").textContent).toBe(EN.errors[code]);
      expect(document.body.textContent).not.toContain("RAW_ENGINE_MESSAGE");
      expect(maybe("preview")).toBeNull();
    },
  );

  it("treats an empty file as empty input", async () => {
    const { onParseHtml } = setup();
    upload(htmlFile("bookmarks.html", " \n"));
    expect((await screen.findByRole("alert")).textContent).toBe(EN.errors.empty_input);
    expect(onParseHtml).not.toHaveBeenCalled();
  });

  it("survives a parser that throws", () => {
    setup(success(), {
      onParseHtml: () => {
        throw new Error("boom");
      },
    });
    paste();
    expect(byId("error").textContent).toBe(EN.errors.parse_failed);
  });

  it("treats a success without projects as nothing found", () => {
    setup(success([]));
    paste();
    expect(byId("error").textContent).toBe(EN.errors.no_github_repos);
  });
});

describe("BookmarkImportModal: preview", () => {
  it("shows the four statistics and the scan summary", () => {
    setup();
    paste();
    expect(byId("stat-found").textContent).toBe(`${EN.statFound}41`);
    expect(byId("stat-new").textContent).toBe(`${EN.statNew}32`);
    expect(byId("stat-owned").textContent).toBe(`${EN.statOwned}9`);
    expect(byId("stat-skipped").textContent).toBe(`${EN.statSkipped}1,186`);
    expect(byId("scanned").textContent).toBe(EN.scanned("1,234", "7"));
    expect(maybe("truncated")).toBeNull();
  });

  it("says when the list was cut short", () => {
    const base = success();
    setup({ ...base, stats: { ...base.stats, truncated: true } });
    paste();
    expect(byId("truncated").textContent).toBe(EN.truncated);
  });

  it("moves focus into the preview, and back when the source is changed", () => {
    setup();
    paste();
    expect(document.activeElement).toBe(byId("preview"));
    fireEvent.click(byId("change"));
    expect(maybe("preview")).toBeNull();
    expect(document.activeElement).toBe(byId("choose"));
  });

  it("filters by folder, including projects in its subfolders", () => {
    setup();
    paste();
    expect(rowNames()).toHaveLength(4);
    fireEvent.click(chip("Dev"));
    expect(chip("Dev").getAttribute("aria-pressed")).toBe("true");
    expect(chip(EN.allFolders).getAttribute("aria-pressed")).toBe("false");
    expect(rowNames()).toEqual(["acme/widget", "acme/owned"]);
    fireEvent.click(chip(EN.allFolders));
    expect(rowNames()).toHaveLength(4);
  });

  it("matches whole folder paths and projects outside any folder", () => {
    setup(
      success(undefined, {
        folderGroups: [
          { folder: "Dev / React", count: 1 },
          { folder: "", count: 1 },
        ],
      }),
    );
    paste();
    fireEvent.click(chip("Dev / React"));
    expect(rowNames()).toEqual(["acme/widget"]);
    fireEvent.click(chip(EN.noFolder));
    expect(rowNames()).toEqual(["solo/loose"]);
  });

  it("shows the number of matching rows on every chip", () => {
    setup(success(undefined, { folderGroups: [{ folder: "Dev", count: 99 }, { folder: "Ghost", count: 3 }] }));
    paste();
    expect(chip("Dev").textContent).toBe("Dev 2");
    expect(chip("Ghost")).toBeUndefined();
  });

  it("lists a project once even when its name differs in case", () => {
    setup(success([WIDGET, repo("Acme/Widget")]));
    paste();
    expect(rowNames()).toEqual(["acme/widget"]);
  });

  it("mounts a long list in pages but imports all of it", () => {
    const many = Array.from({ length: 200 }, (_, i) => repo(`acme/r${i}`));
    const { onConfirmImport } = setup(success(many));
    paste();
    const first = rowNames().length;
    expect(first).toBeLessThan(200);
    fireEvent.click(byId("more"));
    expect(rowNames().length).toBeGreaterThan(first);
    fireEvent.click(byId("confirm"));
    expect(onConfirmImport.mock.calls[0]?.[0].repos).toHaveLength(200);
  });
});

describe("BookmarkImportModal: selection", () => {
  it("starts with only the new projects selected", () => {
    setup();
    paste();
    expect(checkedNames()).toEqual(["acme/widget", "lab/model", "solo/loose"]);
    expect(byId("selected").textContent).toBe(EN.selected("3"));
  });

  it("toggles one project", () => {
    setup();
    paste();
    fireEvent.click(checkbox("acme/widget"));
    expect(checkbox("acme/widget").checked).toBe(false);
    fireEvent.click(checkbox("acme/widget"));
    expect(checkbox("acme/widget").checked).toBe(true);
  });

  it("selects all, none, and only the new ones", () => {
    setup();
    paste();
    fireEvent.click(byId("select-all"));
    expect(checkedNames()).toHaveLength(4);
    fireEvent.click(byId("deselect-all"));
    expect(checkedNames()).toHaveLength(0);
    fireEvent.click(byId("select-all"));
    fireEvent.click(byId("select-new"));
    expect(checkedNames()).toEqual(["acme/widget", "lab/model", "solo/loose"]);
  });

  it("changes only the current folder and mentions what is selected elsewhere", () => {
    setup();
    paste();
    fireEvent.click(chip("Dev"));
    fireEvent.click(byId("deselect-all"));
    expect(byId("selected").textContent).toBe(`${EN.selected("2")} · ${EN.hiddenSelected("2")}`);
    fireEvent.click(chip(EN.allFolders));
    expect(checkedNames()).toEqual(["lab/model", "solo/loose"]);
  });
});

describe("BookmarkImportModal: folder tags", () => {
  it("applies folder tags by default and previews them", () => {
    setup();
    paste();
    expect((byId("apply-tags") as HTMLInputElement).checked).toBe(true);
    const tags = screen.getAllByTestId("bookmark-import-tags")[0]!;
    expect(within(tags).getAllByRole("listitem").map((el) => el.textContent)).toEqual(["dev", "react"]);
    expect(byId("confirm").textContent).toBe(EN.importWithTags("3"));
  });

  it("hides the tags and reports the choice when switched off", () => {
    const { onConfirmImport } = setup();
    paste();
    fireEvent.click(byId("apply-tags"));
    expect(maybe("tags")).toBeNull();
    expect(byId("confirm").textContent).toBe(EN.importPlain("3"));
    fireEvent.click(byId("confirm"));
    expect(onConfirmImport.mock.calls[0]?.[0].applyFolderTags).toBe(false);
  });
});

describe("BookmarkImportModal: import", () => {
  it("submits the selected projects in order, also those hidden by the filter", () => {
    const { onConfirmImport } = setup();
    paste();
    fireEvent.click(chip("AI"));
    fireEvent.click(byId("confirm"));
    expect(onConfirmImport).toHaveBeenCalledExactlyOnceWith({
      repos: [WIDGET, MODEL, LOOSE],
      applyFolderTags: true,
    });
  });

  it("is disabled with nothing selected", () => {
    const { onConfirmImport } = setup();
    paste();
    fireEvent.click(byId("deselect-all"));
    expect(button("confirm").disabled).toBe(true);
    fireEvent.click(byId("confirm"));
    expect(onConfirmImport).not.toHaveBeenCalled();
  });

  it("locks the form while the caller is importing", () => {
    const { update } = setup();
    paste();
    update({ isImporting: true });
    expect(button("confirm").disabled).toBe(true);
    expect(byId("confirm").textContent).toBe(EN.importing);
    expect(checkbox("acme/widget").disabled).toBe(true);
    expect(button("change").disabled).toBe(true);
  });

  it("submits once, waits for the promise, then confirms the result", async () => {
    let finish: () => void = () => {};
    const onConfirmImport = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    setup(success(), { onConfirmImport });
    paste();
    fireEvent.click(byId("confirm"));
    fireEvent.click(byId("confirm"));
    expect(onConfirmImport).toHaveBeenCalledTimes(1);
    expect(byId("confirm").getAttribute("aria-busy")).toBe("true");
    await act(async () => finish());
    expect(byId("status").textContent).toBe(EN.imported("3"));
    expect(button("confirm").disabled).toBe(true);
    expect(byId("cancel").textContent).toBe(EN.close);
  });

  it("keeps the selection when the import fails, so it can be retried", async () => {
    setup(success(), { onConfirmImport: () => Promise.reject(new Error("offline")) });
    paste();
    fireEvent.click(byId("confirm"));
    await waitFor(() => expect(byId("error").textContent).toBe(EN.errors.import_failed));
    expect(checkedNames()).toHaveLength(3);
    expect(button("confirm").disabled).toBe(false);
  });
});

describe("BookmarkImportModal: safety", () => {
  it("links to the repository on GitHub in a new tab without a referrer", () => {
    setup();
    paste();
    const link = screen.getByRole("link", { name: EN.openRepo("acme/widget") });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/widget");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it.each([
    "javascript:alert(1)",
    "http://github.com/acme/widget",
    "https://github.com.evil.test/acme/widget",
    "https://github.com@evil.test/acme/widget",
    "https://github.com/other/repo",
  ])("shows plain text instead of linking to %s", (normalizedUrl) => {
    setup(success([repo("acme/widget", { normalizedUrl })]));
    paste();
    expect(screen.queryByRole("link")).toBeNull();
    expect(rowNames()).toEqual(["acme/widget"]);
  });

  it("escapes markup in every value that comes from the bookmarks", async () => {
    const evil = '<img src=x onerror="globalThis.pwned=1">';
    setup(
      success(
        [repo(evil, { normalizedUrl: evil, bookmarkTitle: evil, folderPath: [evil], suggestedTags: [evil] })],
        { folderGroups: [{ folder: evil, count: 1 }] },
      ),
    );
    upload(htmlFile(`${evil}.html`));
    await screen.findByTestId("bookmark-import-preview");
    expect(document.querySelector("img")).toBeNull();
    expect(chip(evil).textContent).toContain(evil);
    expect(byId("tags").textContent).toBe(evil);
  });

  it("never sets raw HTML", () => {
    const source = readFileSync("src/components/BookmarkImportModal.tsx", "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
  });

  it("keeps the full text of truncated names in a title", () => {
    const long = `acme/${"very-long-name-".repeat(6)}end`;
    const folder = "Folder ".repeat(20).trim();
    setup(success([repo(long, { folderPath: [folder] })], { folderGroups: [{ folder, count: 1 }] }));
    paste();
    const link = screen.getByRole("link");
    expect(link.title).toBe(long);
    expect(link.className).toContain("truncate");
    expect(chip(folder)).toBeDefined();
  });
});

describe("BookmarkImportModal: locales and names", () => {
  it.each(BOOKMARK_IMPORT_LOCALES)("is fully labelled in %s, and names contain the visible text", (locale) => {
    const strings = BOOKMARK_IMPORT_STRINGS[locale];
    setup(success(), { locale });
    expect(screen.getByRole("dialog", { name: strings.title }).getAttribute("lang")).toBe(locale);
    expect(screen.getByLabelText(strings.pasteLabel)).toBe(byId("paste"));

    const checkControls = () => {
      for (const el of byId("dialog").querySelectorAll<HTMLElement>("button, a")) {
        const visible = el.textContent?.trim() ?? "";
        const label = el.getAttribute("aria-label");
        expect(label || visible).not.toBe("");
        if (label && visible) expect(label).toContain(visible);
        expect(el.className).toContain("focus-visible:");
        if (el.tagName === "BUTTON") expect(el.getAttribute("type")).toBe("button");
      }
    };
    checkControls();
    paste();
    checkControls();
    expect(checkbox("acme/widget", strings).getAttribute("aria-label")).toContain("acme/widget");
    expect(screen.getByRole("checkbox", { name: strings.applyTags })).toBe(byId("apply-tags"));
    expect(byId("confirm").textContent).toBe(strings.importWithTags("3"));
  });

  it("has the same keys in all locales and no empty text", () => {
    for (const locale of BOOKMARK_IMPORT_LOCALES) {
      const strings = BOOKMARK_IMPORT_STRINGS[locale];
      expect(Object.keys(strings).sort()).toEqual(Object.keys(EN).sort());
      expect(Object.keys(strings.errors).sort()).toEqual(Object.keys(EN.errors).sort());
      for (const value of [...Object.values(strings), ...Object.values(strings.errors)]) {
        expect(value).not.toBe("");
      }
    }
  });

  it.each(["fr", "", "constructor", undefined])("falls back to English for %s", (locale) => {
    expect(resolveBookmarkImportLocale(locale)).toBe("en");
    setup(success(), { locale });
    expect(screen.getByRole("dialog", { name: EN.title })).toBeTruthy();
  });
});
