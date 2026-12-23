// @vitest-environment happy-dom
/** The collection pack studio: export a curated pack, import somebody else's. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import {
  CollectionPackDialog,
  PACK_LOCALES,
  PACK_MAX_BYTES,
  PACK_MAX_ITEMS,
  PACK_STRINGS,
  buildPackBundle,
  countPackItems,
  isPackTooLarge,
  normalizePackItems,
  packFilename,
  renderPackExport,
  resolvePackLocale,
  serializePackJson,
  serializePackMarkdown,
  type PackPreviewSuccess,
} from "../src/components/CollectionPackDialog";
import { downloadTextFile } from "../src/lib/download";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));
const downloads = vi.mocked(downloadTextFile);

const ITEMS = [
  {
    fullName: "acme/alpha",
    description: "The first pick",
    language: "Rust",
    topics: ["cli", "tools"],
  },
  { fullName: "acme/beta" },
];

const SUCCESS: PackPreviewSuccess = {
  ok: true,
  bundle: {
    schema: "asterism.pack.v1",
    title: "Shared picks",
    createdAt: "2026-12-01T00:00:00.000Z",
    items: [{ fullName: "acme/gamma" }],
  },
  stats: {
    totalValid: 2,
    newCount: 1,
    alreadyOwnedCount: 1,
    droppedInvalidCount: 3,
    duplicateCount: 2,
  },
  newItems: [{ fullName: "acme/gamma", description: "Brand new" }],
  alreadyOwnedItems: [{ fullName: "acme/delta" }],
};

function renderDialog(props: Partial<ComponentProps<typeof CollectionPackDialog>> = {}) {
  return render(
    <CollectionPackDialog
      open
      locale="en"
      exportItems={ITEMS}
      onPreviewImport={() => SUCCESS}
      onConfirmImport={() => {}}
      onClose={() => {}}
      {...props}
    />,
  );
}

const dialog = () => screen.getByRole("dialog");
const tab = (name: string) => screen.getByRole("tab", { name });
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const exportPreview = () => screen.getByTestId("collection-pack-export-preview").textContent ?? "";
const importArea = () => screen.getByLabelText("Paste a pack JSON") as HTMLTextAreaElement;

function stubClipboard(writeText: (text: string) => Promise<void> = async () => undefined) {
  const spy = vi.fn(writeText);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
  return spy;
}

function paste(text: string) {
  fireEvent.change(importArea(), { target: { value: text } });
}

beforeEach(() => downloads.mockClear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* -------------------------------------------------------------------------- */
/* Rendering                                                                   */
/* -------------------------------------------------------------------------- */

describe("CollectionPackDialog — rendering", () => {
  it("renders nothing while it is closed", () => {
    render(
      <CollectionPackDialog
        open={false}
        exportItems={ITEMS}
        onPreviewImport={() => SUCCESS}
        onConfirmImport={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("collection-pack-dialog")).toBeNull();
  });

  it("renders a labelled modal dialog when it is open", () => {
    renderDialog();
    const panel = dialog();
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(panel.getAttribute("aria-label")).toBe("Collection pack studio");
  });

  it("opens on the export tab by default", () => {
    renderDialog();
    expect(tab("Export").getAttribute("aria-selected")).toBe("true");
    expect(tab("Import").getAttribute("aria-selected")).toBe("false");
  });

  it("opens on the import tab when it is asked to", () => {
    renderDialog({ initialTab: "import" });
    expect(tab("Import").getAttribute("aria-selected")).toBe("true");
    expect(tab("Export").getAttribute("aria-selected")).toBe("false");
  });

  it("keeps a single tab stop and ties every tab to its panel", () => {
    renderDialog();
    const stops = screen.getAllByRole("tab").filter((el) => el.tabIndex === 0);
    expect(stops).toHaveLength(1);
    for (const id of ["export", "import"]) {
      const control = tab(id === "export" ? "Export" : "Import");
      const panel = document.getElementById(control.getAttribute("aria-controls") ?? "");
      expect(panel).not.toBeNull();
      expect(panel!.getAttribute("role")).toBe("tabpanel");
    }
  });

  it("gives every button an explicit type", () => {
    renderDialog();
    const buttons = Array.from(dialog().querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(4);
    expect(buttons.every((el) => el.getAttribute("type") === "button")).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Tabs and keyboard                                                           */
/* -------------------------------------------------------------------------- */

describe("CollectionPackDialog — tabs and keyboard", () => {
  it("switches to the import tab on click", () => {
    renderDialog();
    fireEvent.click(tab("Import"));
    expect(tab("Import").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByLabelText("Paste a pack JSON")).toBeTruthy();
  });

  it("follows the arrow keys between the two tabs", () => {
    renderDialog();
    const list = screen.getByRole("tablist");
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(tab("Import").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    expect(tab("Export").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around with the arrow keys", () => {
    renderDialog();
    const list = screen.getByRole("tablist");
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    expect(tab("Import").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(tab("Export").getAttribute("aria-selected")).toBe("true");
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    renderDialog({ onClose });
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores the arrow keys when a modifier is held", () => {
    renderDialog();
    const list = screen.getByRole("tablist");
    fireEvent.keyDown(list, { key: "ArrowRight", metaKey: true });
    expect(tab("Export").getAttribute("aria-selected")).toBe("true");
  });
});

/* -------------------------------------------------------------------------- */
/* Export                                                                      */
/* -------------------------------------------------------------------------- */

describe("CollectionPackDialog — export", () => {
  it("writes the edited title into the JSON preview", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("Collection title"), {
      target: { value: "My CLI picks" },
    });
    const parsed = JSON.parse(exportPreview());
    expect(parsed.title).toBe("My CLI picks");
    expect(parsed.schema).toBe("asterism.pack.v1");
  });

  it("writes the edited summary into the JSON preview", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("Collection summary"), {
      target: { value: "Tools I keep coming back to" },
    });
    expect(JSON.parse(exportPreview()).summary).toBe("Tools I keep coming back to");
  });

  it("omits the curator handle while the anonymous switch is on", () => {
    renderDialog({ curatorHandle: "ada" });
    expect(exportPreview()).toContain("ada");
    fireEvent.click(screen.getByRole("checkbox", { name: "Publish anonymously" }));
    expect(exportPreview()).not.toContain("ada");
    fireEvent.click(screen.getByRole("checkbox", { name: "Publish anonymously" }));
    expect(exportPreview()).toContain("ada");
  });

  it("switches between the JSON and the Markdown preview", () => {
    renderDialog();
    const group = screen.getByRole("radiogroup", { name: "Output format" });
    fireEvent.click(within(group).getByRole("radio", { name: "Markdown" }));
    const preview = exportPreview();
    expect(preview.startsWith("# ")).toBe(true);
    expect(preview).toContain("- [acme/alpha](https://github.com/acme/alpha)");
  });

  it("copies the preview and confirms it", async () => {
    const writeText = stubClipboard();
    renderDialog();
    fireEvent.click(button("Copy pack"));
    await screen.findByText("Copied to the clipboard");
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toBe(exportPreview());
  });

  it("reports a failed copy", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    renderDialog();
    fireEvent.click(button("Copy pack"));
    await screen.findByText(/Copy failed/);
  });

  it("downloads the pack as an asterism pack file", () => {
    renderDialog({ defaultTitle: "My CLI picks" });
    fireEvent.click(button("Download pack"));
    expect(downloads).toHaveBeenCalledTimes(1);
    const options = downloads.mock.calls[0][0];
    expect(options.filename).toBe("my-cli-picks.asterism-pack.json");
    expect(options.mimeType).toContain("application/json");
    expect(JSON.parse(options.content).title).toBe("My CLI picks");
  });

  it("downloads the Markdown preview as a markdown file", () => {
    renderDialog({ defaultTitle: "My CLI picks" });
    const group = screen.getByRole("radiogroup", { name: "Output format" });
    fireEvent.click(within(group).getByRole("radio", { name: "Markdown" }));
    fireEvent.click(button("Download pack"));
    expect(downloads.mock.calls[0][0].filename).toBe("my-cli-picks.md");
  });

  it("refuses to export an empty collection", () => {
    renderDialog({ exportItems: [] });
    expect(screen.getByText(/No repository selected yet/)).toBeTruthy();
    expect(button("Copy pack").disabled).toBe(true);
    expect(button("Download pack").disabled).toBe(true);
  });

  it("uses the caller builder when one is given", () => {
    const onBuildExport = vi.fn(
      (options: { title: string; summary: string; includeCuratorHandle: boolean; format: string }) =>
        "CUSTOM:" + options.title + ":" + options.format,
    );
    renderDialog({ onBuildExport, defaultTitle: "Ignored" });
    expect(exportPreview()).toBe("CUSTOM:Ignored:json");
    expect(onBuildExport).toHaveBeenCalledTimes(1);
  });

  it("keeps the preview focusable and horizontally scrollable", () => {
    renderDialog();
    const preview = screen.getByTestId("collection-pack-export-preview");
    expect(preview.getAttribute("tabindex")).toBe("0");
    expect(preview.getAttribute("role")).toBe("region");
    expect(preview.className).toContain("overflow-x-auto");
  });

  it("renders the preview as text, never as markup", () => {
    renderDialog({
      defaultTitle: "<b>bold</b> title",
      exportItems: [{ fullName: "acme/alpha", description: "<script>alert(1)</script>" }],
    });
    expect(exportPreview()).toContain("<b>bold</b> title");
    expect(dialog().querySelector("script")).toBeNull();
    expect(dialog().querySelector("b")).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Export limit                                                                */
/* -------------------------------------------------------------------------- */

describe("CollectionPackDialog — export limit", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ fullName: `acme/repo-${index}` }));
  const notice = () => screen.queryByTestId("collection-pack-export-limit");

  it("stays quiet while everything fits", () => {
    renderDialog({ exportItems: many(PACK_MAX_ITEMS) });
    expect(notice()).toBeNull();
    expect(button("Download pack").hasAttribute("aria-describedby")).toBe(false);
  });

  it("appears from the first repository that is left out", () => {
    renderDialog({ exportItems: many(PACK_MAX_ITEMS + 1) });
    expect(notice()?.textContent).toContain("first 500 of 501 repositories");
  });

  it("reports the number the pack really carries", () => {
    renderDialog({ exportItems: many(1234) });
    expect(JSON.parse(exportPreview()).items).toHaveLength(500);
    expect(notice()?.textContent).toContain("500 of 1,234");
  });

  it.each([
    ["zh-TW", "本次匯出前 500 筆，總計 1,234 筆"],
    ["zh-CN", "本次导出前 500 个，总计 1,234 个"],
    ["en", "the first 500 of 1,234 repositories"],
    ["ja", "全 1,234 件のうち先頭の 500 件"],
    ["ko", "전체 1,234개 중 처음 500개"],
  ] as const)("explains the limit in %s", (locale, text) => {
    renderDialog({ locale, exportItems: many(1234) });
    expect(notice()?.textContent).toContain(text);
    expect(notice()?.textContent).not.toMatch(/[{}]/);
  });

  it("ignores duplicates and malformed names", () => {
    const items = [...many(PACK_MAX_ITEMS), { fullName: "ACME/repo-1" }, { fullName: "broken" }];
    expect(countPackItems(items)).toBe(PACK_MAX_ITEMS);
    renderDialog({ exportItems: items });
    expect(notice()).toBeNull();
  });

  it("describes the export buttons without interrupting as an alert", () => {
    renderDialog({ exportItems: many(501) });
    for (const name of ["Copy pack", "Download pack"]) {
      expect(button(name).getAttribute("aria-describedby")).toBe(notice()!.id);
    }
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("belongs to the export tab only", () => {
    renderDialog({ exportItems: many(501), initialTab: "import" });
    expect(notice()?.closest('[role="tabpanel"]')?.hasAttribute("hidden")).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Import                                                                      */
/* -------------------------------------------------------------------------- */

describe("CollectionPackDialog — import", () => {
  it("previews the difference of a pasted pack", () => {
    renderDialog({ initialTab: "import" });
    paste(JSON.stringify(SUCCESS.bundle));
    const stats = screen.getByRole("group", { name: "Import difference" });
    expect(stats.textContent).toContain("New");
    expect(stats.textContent).toContain("Already owned");
    expect(stats.textContent).toContain("Skipped invalid");
    expect(stats.textContent).toContain("Skipped duplicate");
    expect(screen.getByText("acme/gamma")).toBeTruthy();
  });

  it("passes the pasted text to the preview callback", () => {
    const onPreviewImport = vi.fn((_raw: string) => SUCCESS);
    renderDialog({ initialTab: "import", onPreviewImport });
    paste("  " + JSON.stringify(SUCCESS.bundle) + "  ");
    expect(onPreviewImport).toHaveBeenCalledTimes(1);
    expect(onPreviewImport.mock.calls[0][0]).toBe(JSON.stringify(SUCCESS.bundle));
  });

  it("lists the new repositories with a truncated title", () => {
    renderDialog({
      initialTab: "import",
      onPreviewImport: () => ({
        ...SUCCESS,
        newItems: [{ fullName: "a-very-long-owner/a-very-long-repository-name" }],
      }),
    });
    paste("{}");
    const entry = screen.getByTitle("a-very-long-owner/a-very-long-repository-name");
    expect(entry.className).toContain("min-w-0");
    expect(entry.querySelector("span")?.className ?? "").toContain("truncate");
  });

  it("disables the confirm button when nothing would be added", () => {
    renderDialog({
      initialTab: "import",
      onPreviewImport: () => ({
        ...SUCCESS,
        stats: { ...SUCCESS.stats, newCount: 0 },
        newItems: [],
      }),
    });
    paste("{}");
    expect(button("Confirm import").disabled).toBe(true);
    expect(screen.getByText(/already in your library/)).toBeTruthy();
  });

  it("keeps the confirm button disabled without a preview", () => {
    renderDialog({ initialTab: "import" });
    expect(button("Confirm import").disabled).toBe(true);
  });

  it("confirms the import with the preview it showed", async () => {
    const onConfirmImport = vi.fn();
    renderDialog({ initialTab: "import", onPreviewImport: () => SUCCESS, onConfirmImport });
    paste("{}");
    fireEvent.click(button("Confirm import"));
    await waitFor(() => expect(onConfirmImport).toHaveBeenCalledTimes(1));
    expect(onConfirmImport.mock.calls[0][0]).toEqual(SUCCESS);
  });

  it.each([
    ["too_large", /larger than the 2 MiB limit/],
    ["invalid_json", /not valid JSON/],
    ["unsupported_schema", /unsupported format version/],
    ["empty_items", /no repository to import/],
    ["invalid_structure", /invalid structure/],
  ] as const)("explains the %s failure in a friendly way", (code, pattern) => {
    renderDialog({
      initialTab: "import",
      onPreviewImport: () => ({ ok: false, code, message: "raw engine message" }),
    });
    paste("{}");
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(pattern);
    expect(alert.textContent).not.toContain("raw engine message");
  });

  it("refuses a file larger than 2 MiB", async () => {
    renderDialog({ initialTab: "import" });
    const input = document.getElementById("collection-pack-import-file") as HTMLInputElement;
    const big = new File([new Uint8Array(PACK_MAX_BYTES + 1)], "big.json", {
      type: "application/json",
    });
    fireEvent.change(input, { target: { files: [big] } });
    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toMatch(/larger than the 2 MiB limit/);
    expect(importArea().value).toBe("");
  });

  it("reads a shared .json file into the paste area", async () => {
    renderDialog({ initialTab: "import" });
    const input = document.getElementById("collection-pack-import-file") as HTMLInputElement;
    const file = new File([JSON.stringify(SUCCESS.bundle)], "pack.json", {
      type: "application/json",
    });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(importArea().value).toContain("asterism.pack.v1"));
    expect(screen.getByText("acme/gamma")).toBeTruthy();
  });

  it("rejects a pasted payload larger than 2 MiB without calling the engine", () => {
    const onPreviewImport = vi.fn(() => SUCCESS);
    renderDialog({ initialTab: "import", onPreviewImport });
    paste("x".repeat(PACK_MAX_BYTES + 1));
    expect(onPreviewImport).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/larger than the 2 MiB limit/);
  });
});

/* -------------------------------------------------------------------------- */
/* Locales                                                                     */
/* -------------------------------------------------------------------------- */

describe("CollectionPackDialog — locales", () => {
  it.each([
    ["zh-TW", "策展合集分享包"],
    ["zh-CN", "策展合集分享包"],
    ["en", "Collection pack studio"],
    ["ja", "キュレーション・パック工房"],
    ["ko", "큐레이션 팩 스튜디오"],
  ] as const)("speaks %s", (locale, title) => {
    renderDialog({ locale });
    expect(dialog().getAttribute("aria-label")).toBe(title);
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolvePackLocale("fr-FR")).toBe("en");
    expect(resolvePackLocale(undefined)).toBe("en");
    renderDialog({ locale: "fr-FR" });
    expect(dialog().getAttribute("aria-label")).toBe("Collection pack studio");
  });

  it("resolves every locale to a complete string table", () => {
    const expected = Object.keys(PACK_STRINGS.en).sort();
    for (const locale of PACK_LOCALES) {
      expect(Object.keys(PACK_STRINGS[locale]).sort()).toEqual(expected);
      expect(Object.keys(PACK_STRINGS[locale].errors).sort()).toEqual(
        Object.keys(PACK_STRINGS.en.errors).sort(),
      );
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

describe("CollectionPackDialog — helpers", () => {
  it("builds a bundle that matches the core schema", () => {
    const bundle = buildPackBundle({
      title: "  Picks  ",
      summary: "",
      includeCuratorHandle: true,
      format: "json",
      curatorHandle: "ada",
      items: ITEMS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    expect(bundle.schema).toBe("asterism.pack.v1");
    expect(bundle.title).toBe("Picks");
    expect(bundle.summary).toBeUndefined();
    expect(bundle.curatorHandle).toBe("ada");
    expect(bundle.items).toHaveLength(2);
  });

  it("drops the curator handle when the pack is anonymous", () => {
    const bundle = buildPackBundle({
      title: "Picks",
      summary: "",
      includeCuratorHandle: false,
      format: "json",
      curatorHandle: "ada",
      items: ITEMS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    expect(bundle.curatorHandle).toBeUndefined();
  });

  it("rejects malformed repository names and de-duplicates", () => {
    const items = normalizePackItems([
      { fullName: "acme/alpha" },
      { fullName: "ACME/Alpha" },
      { fullName: "not-a-name" },
      { fullName: "../etc/passwd" },
    ]);
    expect(items.map((item) => item.fullName)).toEqual(["acme/alpha"]);
  });

  it("serializes JSON with two spaces and one trailing newline", () => {
    const bundle = buildPackBundle({
      title: "Picks",
      summary: "",
      includeCuratorHandle: true,
      format: "json",
      curatorHandle: "ada",
      items: ITEMS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const json = serializePackJson(bundle);
    expect(json.endsWith("\n")).toBe(true);
    expect(json).toContain('\n  "schema": "asterism.pack.v1"');
  });

  it("serializes Markdown with a title and one entry per repository", () => {
    const bundle = buildPackBundle({
      title: "Picks",
      summary: "A short note",
      includeCuratorHandle: true,
      format: "markdown",
      curatorHandle: "ada",
      items: ITEMS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const markdown = serializePackMarkdown(bundle);
    expect(markdown.startsWith("# Picks\n")).toBe(true);
    expect(markdown).toContain("Curated by @ada");
    expect(markdown).toContain("2 repositories");
    expect(markdown).toContain("- [acme/beta](https://github.com/acme/beta)");
  });

  it("escapes markup in the Markdown form", () => {
    const bundle = buildPackBundle({
      title: "<script>alert(1)</script>",
      summary: "",
      includeCuratorHandle: true,
      format: "markdown",
      items: [{ fullName: "acme/alpha", description: "javascript:alert(1)" }],
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const markdown = serializePackMarkdown(bundle);
    expect(markdown).not.toContain("<script>");
    expect(markdown).toContain("&lt;script&gt;");
    expect(markdown).toContain("javascript&#58;");
  });

  it("renders the export with the requested format", () => {
    const context = {
      title: "Picks",
      summary: "",
      includeCuratorHandle: true,
      format: "markdown" as const,
      curatorHandle: "ada",
      items: ITEMS,
      createdAt: "2026-12-01T00:00:00.000Z",
    };
    expect(renderPackExport(context).startsWith("# Picks")).toBe(true);
    expect(renderPackExport({ ...context, format: "json" }).startsWith("{")).toBe(true);
  });

  it("names the downloaded file after the title and the format", () => {
    expect(packFilename("My CLI picks", "json")).toBe("my-cli-picks.asterism-pack.json");
    expect(packFilename("My CLI picks", "markdown")).toBe("my-cli-picks.md");
    expect(packFilename("", "json")).toBe("collection.asterism-pack.json");
  });

  it("detects a payload over the 2 MiB limit", () => {
    expect(isPackTooLarge("x".repeat(PACK_MAX_BYTES + 1))).toBe(true);
    expect(isPackTooLarge("x".repeat(10))).toBe(false);
  });
});
