// @vitest-environment happy-dom
/**
 * Notes vault studio: browse, preview, copy and download a whole notes vault.
 *
 * Covers what a curator can see and do (live rebuild, file browsing, copy,
 * download), the safety defaults (masking on, untrusted text stays text) and
 * the accessibility contract (dialog, listbox, label-in-name, five locales).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState, type ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NOTES_VAULT_LOCALES,
  NOTES_VAULT_STRINGS,
  NotesVaultExportModal,
  mergeVaultFiles,
  notesVaultFilename,
  resolveNotesVaultLocale,
  type VaultBuildResultView,
  type VaultPreviewFile,
} from "../src/components/NotesVaultExportModal";
import * as download from "../src/lib/download";

type Props = ComponentProps<typeof NotesVaultExportModal>;
type BuildOptions = Parameters<Props["onBuildVault"]>[0];

const en = NOTES_VAULT_STRINGS.en;

const FILES: VaultPreviewFile[] = [
  { relativePath: "INDEX.md", content: "---\ntitle: Vault\n---\n\n[[topics/rust]]\n" },
  { relativePath: "topics/rust.md", content: "# Rust\n\n[[repos/rust-lang__rust]]\n" },
  { relativePath: "repos/rust-lang__rust.md", content: "---\nrepo: rust-lang/rust\n---\n" },
  { relativePath: "repos/vercel__next.js.md", content: "---\nrepo: vercel/next.js\n---\n" },
];

function makeResult(files: readonly VaultPreviewFile[] = FILES, skippedCount = 0): VaultBuildResultView {
  return {
    files,
    stats: { repoPageCount: 2, topicMocCount: 1, totalFiles: files.length, skippedCount },
  };
}

function renderModal(props: Partial<Props> = {}) {
  const onBuildVault = vi.fn<(options: BuildOptions) => VaultBuildResultView>(() => makeResult());
  const onClose = vi.fn();
  const view = render(
    <NotesVaultExportModal
      open
      locale="en"
      onBuildVault={onBuildVault}
      onClose={onClose}
      {...props}
    />,
  );
  return { ...view, onBuildVault, onClose };
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  const spy = vi.fn(writeText);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
  return spy;
}

const previewText = () => screen.getByTestId("notes-vault-code").textContent;
const listbox = () => screen.getByRole("listbox");
const selectedPath = () =>
  screen.getAllByRole("option").find((el) => el.getAttribute("aria-selected") === "true")?.title;
const press = (key: string, init = {}) => fireEvent.keyDown(listbox(), { key, ...init });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const checkbox = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
const titleInput = () => screen.getByLabelText(en.vaultTitleLabel) as HTMLInputElement;
const statusText = () => screen.getByTestId("notes-vault-status").textContent;
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("shell", () => {
  it("renders nothing and builds nothing while closed", () => {
    const { onBuildVault } = renderModal({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onBuildVault).not.toHaveBeenCalled();
  });

  it("opens as a named modal dialog", () => {
    renderModal();
    const dialog = screen.getByRole("dialog", { name: en.title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("closes on Escape", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the close button and from the backdrop", () => {
    const { onClose } = renderModal();
    fireEvent.click(button(en.close));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("moves focus into the dialog and gives it back on close", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Export
          </button>
          <NotesVaultExportModal
            open={open}
            locale="en"
            onBuildVault={() => makeResult()}
            onClose={() => setOpen(false)}
          />
        </>
      );
    }
    render(<Host />);
    const opener = button("Export");
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("restores the safe defaults every time it opens", () => {
    const props = { locale: "en", onBuildVault: () => makeResult(), onClose: () => undefined };
    const { rerender } = render(<NotesVaultExportModal open {...props} />);
    fireEvent.click(checkbox(en.redactSecrets));
    expect(checkbox(en.redactSecrets).checked).toBe(false);
    rerender(<NotesVaultExportModal open={false} {...props} />);
    rerender(<NotesVaultExportModal open {...props} />);
    expect(checkbox(en.redactSecrets).checked).toBe(true);
  });
});

describe("options and live rebuild", () => {
  it("builds first with masking on and unannotated stars off", () => {
    const { onBuildVault } = renderModal({ defaultVaultTitle: "My brain" });
    expect(onBuildVault).toHaveBeenCalledTimes(1);
    expect(onBuildVault).toHaveBeenCalledWith({
      vaultTitle: "My brain",
      includeNotes: false,
      includeUnannotated: false,
      redactSecrets: true,
      locale: "en",
    });
  });

  it("uses the localised title when none is given", () => {
    const { onBuildVault } = renderModal({ locale: "zh-TW" });
    expect(onBuildVault.mock.lastCall?.[0]).toMatchObject({
      vaultTitle: "Asterism 知識庫",
      locale: "zh-TW",
    });
  });

  it("rebuilds when unannotated stars are included", () => {
    const { onBuildVault } = renderModal();
    fireEvent.click(checkbox(en.includeUnannotated));
    expect(onBuildVault.mock.lastCall?.[0]).toMatchObject({
      includeUnannotated: true,
      redactSecrets: true,
    });
  });

  it("rebuilds and warns when masking is turned off", () => {
    const { onBuildVault } = renderModal();
    expect(screen.queryByText(en.redactOffWarning)).toBeNull();
    fireEvent.click(checkbox(en.redactSecrets));
    expect(onBuildVault.mock.lastCall?.[0]).toMatchObject({ redactSecrets: false });
    expect(screen.getByText(en.redactOffWarning)).toBeTruthy();
  });

  it("rebuilds with a trimmed title", () => {
    const { onBuildVault } = renderModal();
    fireEvent.change(titleInput(), { target: { value: "  Second brain " } });
    expect(onBuildVault.mock.lastCall?.[0].vaultTitle).toBe("Second brain");
  });

  it("falls back to the default when the title is blank", () => {
    const { onBuildVault } = renderModal({ defaultVaultTitle: "My brain" });
    fireEvent.change(titleInput(), { target: { value: "   " } });
    expect(onBuildVault.mock.lastCall?.[0].vaultTitle).toBe("My brain");
  });

  it("shows the statistics and updates them after a rebuild", () => {
    renderModal({
      onBuildVault: ({ includeUnannotated }) =>
        makeResult(includeUnannotated ? FILES : FILES.slice(0, 1)),
    });
    const stat = (label: string) =>
      within(screen.getByTestId("notes-vault-stats")).getByText(label).nextElementSibling?.textContent;
    expect(stat(en.statRepoPages)).toBe("2");
    expect(stat(en.statTopicMocs)).toBe("1");
    expect(stat(en.statTotalFiles)).toBe("1");
    fireEvent.click(checkbox(en.includeUnannotated));
    expect(stat(en.statTotalFiles)).toBe("4");
  });

  it("mentions skipped stars only when there are some", () => {
    const { unmount } = renderModal();
    expect(screen.queryByText(en.statSkipped)).toBeNull();
    unmount();
    renderModal({ onBuildVault: () => makeResult(FILES, 7) });
    expect(screen.getByText(en.statSkipped).nextElementSibling?.textContent).toBe("7");
  });
});

describe("file browser", () => {
  it("groups the files by folder and previews the first one", () => {
    renderModal();
    expect(screen.getAllByTestId("notes-vault-folder").map((el) => el.title)).toEqual([
      "topics",
      "repos",
    ]);
    expect(selectedPath()).toBe("INDEX.md");
    expect(previewText()).toBe(FILES[0].content);
  });

  it("lists root files first, whatever the build order", () => {
    renderModal({ onBuildVault: () => makeResult([...FILES].reverse()) });
    expect(screen.getAllByRole("option")[0].title).toBe("INDEX.md");
  });

  it("previews a clicked file", () => {
    renderModal();
    fireEvent.click(screen.getByRole("option", { name: "topics/rust.md" }));
    expect(selectedPath()).toBe("topics/rust.md");
    expect(previewText()).toBe(FILES[1].content);
  });

  it("moves with ArrowDown and ArrowUp", () => {
    renderModal();
    press("ArrowDown");
    press("ArrowDown");
    expect(previewText()).toBe(FILES[2].content);
    press("ArrowUp");
    expect(previewText()).toBe(FILES[1].content);
  });

  it("stops at both ends and jumps with Home and End", () => {
    renderModal();
    press("ArrowUp");
    expect(selectedPath()).toBe("INDEX.md");
    press("End");
    press("ArrowDown");
    expect(selectedPath()).toBe("repos/vercel__next.js.md");
    press("Home");
    expect(selectedPath()).toBe("INDEX.md");
  });

  it("leaves modified arrow keys to the browser", () => {
    renderModal();
    press("ArrowDown", { altKey: true });
    expect(selectedPath()).toBe("INDEX.md");
  });

  it("points aria-activedescendant at the selected option", () => {
    renderModal();
    press("ArrowDown");
    const active = document.getElementById(listbox().getAttribute("aria-activedescendant")!);
    expect(active?.title).toBe("topics/rust.md");
    expect(listbox().tabIndex).toBe(0);
  });

  it("walks past two files that share a path", () => {
    const twins = [
      { relativePath: "repos/a.md", content: "one" },
      { relativePath: "repos/a.md", content: "two" },
      { relativePath: "repos/b.md", content: "three" },
    ];
    renderModal({ onBuildVault: () => makeResult(twins) });
    press("ArrowDown");
    expect(previewText()).toBe("two");
    press("ArrowDown");
    expect(previewText()).toBe("three");
  });

  it("truncates long names and keeps the full path as a title", () => {
    const relativePath = `repos/${"very-long-name-".repeat(12)}.md`;
    renderModal({ onBuildVault: () => makeResult([{ relativePath, content: "x" }]) });
    const option = screen.getByRole("option");
    expect(option.title).toBe(relativePath);
    expect(option.querySelector("span")?.className).toContain("truncate");
    expect(screen.getByTestId("notes-vault-current-path").title).toBe(relativePath);
  });

  it("keeps the open file across a rebuild that moves it", () => {
    renderModal({
      onBuildVault: ({ includeUnannotated }) =>
        makeResult(
          includeUnannotated ? [{ relativePath: "README.md", content: "new" }, ...FILES] : FILES,
        ),
    });
    fireEvent.click(screen.getByRole("option", { name: "topics/rust.md" }));
    fireEvent.click(checkbox(en.includeUnannotated));
    expect(selectedPath()).toBe("topics/rust.md");
    expect(previewText()).toBe(FILES[1].content);
  });

  it("returns to the first file when the open one disappears", () => {
    renderModal({
      onBuildVault: ({ redactSecrets }) => makeResult(redactSecrets ? FILES : FILES.slice(0, 2)),
    });
    press("End");
    fireEvent.click(checkbox(en.redactSecrets));
    expect(selectedPath()).toBe("INDEX.md");
  });

  it("mounts only nearby rows of a huge vault, and always the selected one", () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({
      relativePath: `repos/repo-${i}.md`,
      content: `note ${i}`,
    }));
    renderModal({ onBuildVault: () => makeResult(many) });
    press("End");
    expect(screen.getAllByRole("option").length).toBeLessThan(60);
    expect(previewText()).toBe("note 4999");
    const active = document.getElementById(listbox().getAttribute("aria-activedescendant")!);
    expect(active?.getAttribute("aria-posinset")).toBe("5000");
    expect(active?.getAttribute("aria-setsize")).toBe("5000");
  });

  it("offers a focusable, scrollable, named preview", () => {
    renderModal();
    const preview = screen.getByRole("region", { name: `${en.previewLabel}: INDEX.md` });
    expect(preview.tagName).toBe("PRE");
    expect(preview.tabIndex).toBe(0);
    expect(preview.style.overflowX).toBe("auto");
    expect(preview.querySelector("code")).toBeTruthy();
  });
});

describe("copy", () => {
  it("copies the open file and confirms it", async () => {
    const writeText = stubClipboard(async () => undefined);
    renderModal();
    press("ArrowDown");
    await click(button(en.copyFile));
    expect(writeText).toHaveBeenCalledWith(FILES[1].content);
    expect(button(en.copied)).toBeTruthy();
    expect(statusText()).toBe(en.copied);
  });

  it("copies every file as one Markdown document", async () => {
    const writeText = stubClipboard(async () => undefined);
    renderModal();
    await click(button(en.copyAll));
    expect(writeText).toHaveBeenCalledWith(mergeVaultFiles(FILES));
    expect(statusText()).toBe(en.copied);
  });

  it("clears the confirmation after a moment", async () => {
    vi.useFakeTimers();
    stubClipboard(async () => undefined);
    renderModal();
    await click(button(en.copyFile));
    expect(statusText()).toBe(en.copied);
    act(() => void vi.advanceTimersByTime(3000));
    expect(statusText()).toBe("");
    expect(button(en.copyFile)).toBeTruthy();
  });

  it("clears the confirmation when another file is opened", async () => {
    stubClipboard(async () => undefined);
    renderModal();
    await click(button(en.copyFile));
    press("ArrowDown");
    expect(statusText()).toBe("");
  });

  it("does not confirm a copy that finishes after another file was opened", async () => {
    let finish = () => undefined as void;
    stubClipboard(() => new Promise<void>((done) => (finish = done)));
    renderModal();
    await click(button(en.copyFile));
    press("ArrowDown");
    await act(async () => finish());
    expect(statusText()).toBe("");
  });

  it("explains a refused clipboard", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    renderModal();
    await click(button(en.copyFile));
    expect(statusText()).toBe(en.copyFailed);
  });
});

describe("download", () => {
  it("hands the built vault and its title to the caller", async () => {
    const onDownloadAll = vi.fn();
    const fallback = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    const result = makeResult();
    renderModal({ onDownloadAll, onBuildVault: () => result, defaultVaultTitle: "My brain" });
    await click(button(en.downloadAll));
    expect(onDownloadAll).toHaveBeenCalledExactlyOnceWith(result, "My brain");
    expect(fallback).not.toHaveBeenCalled();
    expect(statusText()).toBe(en.downloaded);
  });

  it("ignores a second click while a download is running", async () => {
    let finish = () => undefined as void;
    const onDownloadAll = vi.fn(() => new Promise<void>((done) => (finish = done)));
    renderModal({ onDownloadAll });
    await click(button(en.downloadAll));
    await click(button(en.downloadAll));
    expect(onDownloadAll).toHaveBeenCalledTimes(1);
    expect(button(en.downloadAll).getAttribute("aria-busy")).toBe("true");
    await act(async () => finish());
    expect(button(en.downloadAll).getAttribute("aria-busy")).toBe("false");
  });

  it("reports a failed download", async () => {
    renderModal({ onDownloadAll: () => Promise.reject(new Error("disk full")) });
    await click(button(en.downloadAll));
    expect(statusText()).toBe(en.downloadFailed);
  });

  it("downloads one merged Markdown file without a caller", async () => {
    const fallback = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderModal({ defaultVaultTitle: "My brain" });
    expect(screen.getByText(en.mergedHint)).toBeTruthy();
    await click(button(en.downloadAll));
    const options = fallback.mock.calls[0][0];
    expect(options.filename).toBe("My-brain-vault.md");
    for (const file of FILES) {
      expect(options.content).toContain(`<!-- file: ${file.relativePath} -->`);
      expect(options.content).toContain(file.content);
    }
  });

  it("keeps a hostile path inside its comment", () => {
    const merged = mergeVaultFiles([{ relativePath: "a--><script>\nb.md", content: "ok" }]);
    expect(merged.split("\n")[0]).toMatch(/^<!-- file: [^<>]* -->$/);
    expect(merged).not.toContain("<script>");
  });

  it("makes a safe file name from any title", () => {
    expect(notesVaultFilename('../..\\a:b*?"<c>|')).not.toMatch(/[<>:"/\\|?*]/);
    expect(notesVaultFilename("我的 第二大腦")).toBe("我的-第二大腦-vault.md");
    expect(notesVaultFilename(" ... ")).toBe("asterism-vault.md");
    expect(notesVaultFilename("x".repeat(500)).length).toBeLessThan(80);
  });
});

describe("empty and failed builds", () => {
  it("disables both actions and explains an empty vault", () => {
    renderModal({ onBuildVault: () => makeResult([]) });
    expect(screen.getByText(en.empty)).toBeTruthy();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(button(en.copyFile).disabled).toBe(true);
    expect(button(en.downloadAll).disabled).toBe(true);
  });

  it("asks for private notes only when the reader turns them on", () => {
    const { onBuildVault } = renderModal();
    expect(checkbox(en.includeNotes).checked).toBe(false);
    expect(onBuildVault.mock.lastCall?.[0].includeNotes).toBe(false);
    fireEvent.click(checkbox(en.includeNotes));
    expect(onBuildVault.mock.lastCall?.[0].includeNotes).toBe(true);
  });

  it("recovers from an empty vault when an option adds files", () => {
    renderModal({
      onBuildVault: ({ includeUnannotated }) => makeResult(includeUnannotated ? FILES : []),
    });
    fireEvent.click(checkbox(en.includeUnannotated));
    expect(screen.queryByTestId("notes-vault-empty")).toBeNull();
    expect(button(en.downloadAll).disabled).toBe(false);
  });

  it("stays open and says so when the build throws", () => {
    renderModal({
      onBuildVault: () => {
        throw new Error("boom");
      },
    });
    expect(screen.getByRole("alert").textContent).toBe(en.buildFailed);
    expect(button(en.downloadAll).disabled).toBe(true);
  });
});

describe("locales", () => {
  it.each(NOTES_VAULT_LOCALES)("renders the whole dialog in %s", (locale) => {
    const copy = NOTES_VAULT_STRINGS[locale];
    const { onBuildVault } = renderModal({ locale });
    expect(screen.getByRole("dialog", { name: copy.title }).lang).toBe(locale);
    expect(checkbox(copy.includeUnannotated).checked).toBe(false);
    expect(checkbox(copy.redactSecrets).checked).toBe(true);
    expect(button(copy.copyFile)).toBeTruthy();
    expect(button(copy.downloadAll)).toBeTruthy();
    expect(screen.getByRole("listbox", { name: copy.filesLabel })).toBeTruthy();
    expect(onBuildVault.mock.lastCall?.[0].locale).toBe(locale);
  });

  it("has every string in every locale", () => {
    for (const locale of NOTES_VAULT_LOCALES) {
      const copy = NOTES_VAULT_STRINGS[locale];
      expect(Object.keys(copy).sort()).toEqual(Object.keys(en).sort());
      for (const text of Object.values(copy)) expect(text.trim()).not.toBe("");
      expect(copy.openFolderFailed).toContain("{folder}");
      expect(copy.savedToFolder).toMatch(/\{count\}.*\{folder\}|\{folder\}.*\{count\}/);
    }
  });

  it("falls back to English for unknown locales", () => {
    renderModal({ locale: "fr-FR" });
    expect(screen.getByRole("dialog", { name: en.title })).toBeTruthy();
    expect(resolveNotesVaultLocale(undefined)).toBe("en");
    expect(resolveNotesVaultLocale("")).toBe("en");
  });

  it("understands regional and script tags", () => {
    expect(resolveNotesVaultLocale("zh_Hant_HK")).toBe("zh-TW");
    expect(resolveNotesVaultLocale("zh-Hans-TW")).toBe("zh-CN");
    expect(resolveNotesVaultLocale("ja-JP")).toBe("ja");
    expect(resolveNotesVaultLocale("ko-KR")).toBe("ko");
  });
});

describe("saving to a local folder", () => {
  const save = () => screen.getByTestId("notes-vault-save-folder") as HTMLButtonElement;

  it("has no button for it unless the host can do it", () => {
    renderModal();
    expect(screen.queryByTestId("notes-vault-save-folder")).toBeNull();
  });

  it("hands over the previewed vault and says where it went", async () => {
    const onSaveToFolder = vi.fn(async () => ({ folderName: "Notes-20261224-103000Z", fileCount: 4 }));
    renderModal({ onSaveToFolder });
    fireEvent.change(titleInput(), { target: { value: "Notes" } });
    await click(save());
    expect(onSaveToFolder).toHaveBeenCalledExactlyOnceWith(makeResult(), "Notes");
    expect(statusText()).toBe(
      "Files saved: 4. Location: exports/Notes-20261224-103000Z in the local data folder",
    );
  });

  it("does not start a second save while one is running", async () => {
    let finish = (_: { folderName: string; fileCount: number }) => {};
    const onSaveToFolder = vi.fn(
      () => new Promise<{ folderName: string; fileCount: number }>((resolve) => (finish = resolve)),
    );
    renderModal({ onSaveToFolder });
    await click(save());
    await click(save());
    expect(onSaveToFolder).toHaveBeenCalledTimes(1);
    expect(save().getAttribute("aria-busy")).toBe("true");
    expect(statusText()).toBe(en.savingToFolder);
    await act(async () => finish({ folderName: "x", fileCount: 1 }));
    expect(save().getAttribute("aria-busy")).toBe("false");
  });

  it("reports a failure and allows another try", async () => {
    const onSaveToFolder = vi
      .fn<NonNullable<Props["onSaveToFolder"]>>()
      .mockRejectedValueOnce(new Error("vault_io"))
      .mockResolvedValueOnce({ folderName: "x", fileCount: 1 });
    renderModal({ onSaveToFolder });
    await click(save());
    expect(statusText()).toBe(en.saveToFolderFailed);
    await click(save());
    expect(statusText()).toContain("exports/x");
  });

  it("is off while there is nothing to save", () => {
    renderModal({ onBuildVault: () => makeResult([]), onSaveToFolder: vi.fn() });
    expect(save().disabled).toBe(true);
  });
});

describe("opening the saved folder", () => {
  const folderName = "Notes-20261224-103000Z";
  const save = () => screen.getByTestId("notes-vault-save-folder");
  const openButton = () => screen.queryByTestId("notes-vault-open-folder") as HTMLButtonElement | null;
  const onSaveToFolder = async () => ({ folderName, fileCount: 4 });

  it("offers the folder only after a successful save", async () => {
    const onOpenFolder = vi.fn(async () => {});
    renderModal({
      onOpenFolder,
      onSaveToFolder: vi
        .fn<NonNullable<Props["onSaveToFolder"]>>()
        .mockRejectedValueOnce(new Error("vault_io"))
        .mockResolvedValueOnce({ folderName, fileCount: 4 }),
    });
    expect(openButton()).toBeNull();
    await click(save());
    expect(openButton()).toBeNull();
    await click(save());
    await click(openButton()!);
    expect(onOpenFolder).toHaveBeenCalledExactlyOnceWith(folderName);
    expect(statusText()).toContain(`exports/${folderName}`);
  });

  it("has no button when the host cannot open folders or gave no folder name", async () => {
    renderModal({ onSaveToFolder });
    await click(save());
    expect(openButton()).toBeNull();
    cleanup();
    renderModal({
      onSaveToFolder: async () => ({ folderName: "", fileCount: 4 }),
      onOpenFolder: vi.fn(),
    });
    await click(save());
    expect(openButton()).toBeNull();
  });

  it.each(NOTES_VAULT_LOCALES)("names the button and reports a failure in %s", async (locale) => {
    const copy = NOTES_VAULT_STRINGS[locale];
    const onOpenFolder = vi
      .fn<NonNullable<Props["onOpenFolder"]>>()
      .mockRejectedValueOnce(new Error("export_folder_missing"))
      .mockResolvedValueOnce();
    renderModal({ locale, onSaveToFolder, onOpenFolder });
    await click(save());
    const saved = statusText();
    expect(button(copy.openFolder)).toBe(openButton());
    await click(openButton()!);
    expect(statusText()).toBe(copy.openFolderFailed.replace("{folder}", folderName));
    await click(openButton()!);
    expect(statusText()).toBe(saved);
  });

  it("does not open the folder twice while the first request is running", async () => {
    let finish = () => {};
    const onOpenFolder = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    renderModal({ onSaveToFolder, onOpenFolder });
    await click(save());
    await click(openButton()!);
    await click(openButton()!);
    expect(onOpenFolder).toHaveBeenCalledTimes(1);
    expect(openButton()!.getAttribute("aria-busy")).toBe("true");
    await act(async () => finish());
    expect(openButton()!.getAttribute("aria-busy")).toBe("false");
  });

  it("ignores a late failure once a newer export has been saved", async () => {
    let fail = (_: Error) => {};
    const names = ["first", "second"];
    renderModal({
      onSaveToFolder: async () => ({ folderName: names.shift()!, fileCount: 1 }),
      onOpenFolder: () => new Promise<void>((_, reject) => (fail = reject)),
    });
    await click(save());
    await click(openButton()!);
    await click(save());
    await act(async () => fail(new Error("late")));
    expect(statusText()).toContain("exports/second");
    expect(statusText()).not.toContain(en.openFolderFailed.split("{")[0]!);
  });
});

describe("safety and accessibility", () => {
  it("renders hostile paths and content as plain text", () => {
    const content = '<img src=x onerror="alert(1)"><script>alert(1)</script>';
    const relativePath = "repos/<img src=x onerror=alert(1)>.md";
    renderModal({ onBuildVault: () => makeResult([{ relativePath, content }]) });
    expect(previewText()).toBe(content);
    expect(document.querySelector("img, script")).toBeNull();
    expect(screen.getByTestId("notes-vault-current-path").textContent).toBe(relativePath);
  });

  it("never injects HTML", () => {
    const path = ["src", "apps/web/src"]
      .map((root) => resolve(process.cwd(), root, "components/NotesVaultExportModal.tsx"))
      .find((candidate) => existsSync(candidate));
    const source = readFileSync(path!, "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
  });

  it("gives every button an explicit type", () => {
    renderModal();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(4);
    for (const element of buttons) expect(element.getAttribute("type")).toBe("button");
  });

  it("keeps the visible label inside every accessible name (WCAG 2.5.3)", () => {
    renderModal();
    const labelled = document.querySelectorAll("button[aria-label], [role=option][aria-label]");
    expect(labelled.length).toBe(FILES.length + 1);
    for (const element of labelled) {
      expect(element.getAttribute("aria-label")).toContain(element.textContent?.trim() ?? "");
    }
  });
});
