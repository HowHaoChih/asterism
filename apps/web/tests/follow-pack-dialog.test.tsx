// @vitest-environment happy-dom
/**
 * The follow pack studio: export the tastemakers you follow as a shareable
 * asterism.followpack.v1 bundle (JSON, OPML, Markdown), and import somebody
 * else's bundle.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import {
  FOLLOW_PACK_LOCALES,
  FOLLOW_PACK_MAX_BYTES,
  FOLLOW_PACK_MAX_CURATORS,
  FOLLOW_PACK_STRINGS,
  FollowPackDialog,
  buildFollowPackDocument,
  countFollowPackCurators,
  followPackFilename,
  isFollowPackTooLarge,
  isValidFollowPackLogin,
  normalizeFollowPackCurators,
  renderFollowPackExport,
  resolveFollowPackLocale,
  sanitizeFollowPackText,
  serializeFollowPackJson,
  serializeFollowPackMarkdown,
  serializeFollowPackOpml,
  type FollowPackPreviewSuccess,
} from "../src/components/FollowPackDialog";
import { downloadTextFile } from "../src/lib/download";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));
const downloads = vi.mocked(downloadTextFile);

const CURATORS = [
  {
    login: "ada",
    displayName: "Ada Lovelace",
    focusAreas: ["compilers", "cli"],
    pitch: "Reads the room before the room reads her.",
  },
  { login: "grace" },
  { login: "linus" },
];

const SUCCESS: FollowPackPreviewSuccess = {
  ok: true,
  pack: {
    schema: "asterism.followpack.v1",
    title: "Shared tastemakers",
    createdAt: "2026-12-01T00:00:00.000Z",
    curators: [{ login: "ada" }],
  },
  stats: {
    totalValid: 3,
    newCount: 1,
    alreadyFollowingCount: 2,
    droppedInvalidCount: 4,
    duplicateCount: 2,
  },
  newCurators: [{ login: "ada", displayName: "Ada Lovelace" }],
  alreadyFollowing: [{ login: "grace" }],
};

function renderDialog(props: Partial<ComponentProps<typeof FollowPackDialog>> = {}) {
  return render(
    <FollowPackDialog
      open
      locale="en"
      authorHandle="octocat"
      curators={CURATORS}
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
const mainTabList = () => screen.getByRole("tablist", { name: "Follow pack studio" });
const formatTabList = () => screen.getByRole("tablist", { name: "Output format" });
const exportPreview = () => screen.getByTestId("follow-pack-export-preview").textContent ?? "";
const importArea = () => screen.getByLabelText("Paste a follow pack JSON") as HTMLTextAreaElement;

function stubClipboard(writeText: (text: string) => Promise<void> = async () => undefined) {
  const spy = vi.fn(writeText);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
  return spy;
}

function paste(text: string) {
  fireEvent.change(importArea(), { target: { value: text } });
}

/**
 * The component source, read from disk.
 *
 * The happy-dom environment does not always hand out a file: URL for
 * `import.meta.url`, so the working directory is the second chance.
 */
function readComponentSource(): string {
  const candidates = [
    () => readFileSync(new URL("../src/components/FollowPackDialog.tsx", import.meta.url), "utf8"),
    () => readFileSync(resolve(process.cwd(), "src/components/FollowPackDialog.tsx"), "utf8"),
    () =>
      readFileSync(resolve(process.cwd(), "apps/web/src/components/FollowPackDialog.tsx"), "utf8"),
  ];
  for (const read of candidates) {
    try {
      return read();
    } catch {
      // Try the next location.
    }
  }
  throw new Error("FollowPackDialog.tsx could not be read");
}

/** The accessible name a screen reader would announce. */
function accessibleName(el: Element): string {
  const label = el.getAttribute("aria-label");
  if (label) return label.trim();
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    return labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
      .trim();
  }
  return (el.textContent ?? "").trim();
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

describe("FollowPackDialog — rendering", () => {
  it("renders nothing while it is closed", () => {
    render(
      <FollowPackDialog
        open={false}
        curators={CURATORS}
        onPreviewImport={() => SUCCESS}
        onConfirmImport={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("follow-pack-dialog")).toBeNull();
  });

  it("renders a labelled modal dialog when it is open", () => {
    renderDialog();
    const panel = dialog();
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(panel.getAttribute("aria-label")).toBe("Follow pack studio");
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

  it("keeps one tab stop per tablist and ties every tab to its panel", () => {
    renderDialog();
    for (const list of [mainTabList(), formatTabList()]) {
      const stops = within(list).getAllByRole("tab").filter((el) => el.tabIndex === 0);
      expect(stops).toHaveLength(1);
    }
    for (const [name, id] of [
      ["Export", "follow-pack-panel-export"],
      ["Import", "follow-pack-panel-import"],
    ] as const) {
      const control = tab(name);
      expect(control.getAttribute("aria-controls")).toBe(id);
      const panel = document.getElementById(id);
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

  it("focuses the dialog panel when it opens", () => {
    renderDialog();
    expect(document.activeElement).toBe(dialog());
  });
});

/* -------------------------------------------------------------------------- */
/* Tabs and keyboard                                                           */
/* -------------------------------------------------------------------------- */

describe("FollowPackDialog — tabs and keyboard", () => {
  it("switches to the import tab on click", () => {
    renderDialog();
    fireEvent.click(tab("Import"));
    expect(tab("Import").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByLabelText("Paste a follow pack JSON")).toBeTruthy();
  });

  it("follows the arrow keys between the two tabs", () => {
    renderDialog();
    fireEvent.keyDown(mainTabList(), { key: "ArrowRight" });
    expect(tab("Import").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(mainTabList(), { key: "ArrowLeft" });
    expect(tab("Export").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around with the arrow keys", () => {
    renderDialog();
    fireEvent.keyDown(mainTabList(), { key: "ArrowLeft" });
    expect(tab("Import").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(mainTabList(), { key: "ArrowRight" });
    expect(tab("Export").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first and the last tab with Home and End", () => {
    renderDialog();
    fireEvent.keyDown(mainTabList(), { key: "End" });
    expect(tab("Import").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(mainTabList(), { key: "Home" });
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
    fireEvent.keyDown(mainTabList(), { key: "ArrowRight", metaKey: true });
    expect(tab("Export").getAttribute("aria-selected")).toBe("true");
  });

  it("switches the output format on click", () => {
    renderDialog();
    fireEvent.click(tab("Markdown"));
    expect(tab("Markdown").getAttribute("aria-selected")).toBe("true");
    expect(exportPreview().startsWith("# ")).toBe(true);
    fireEvent.click(tab("OPML"));
    expect(exportPreview().startsWith("<?xml")).toBe(true);
  });

  it("follows the arrow keys between the three format tabs", () => {
    renderDialog();
    fireEvent.keyDown(formatTabList(), { key: "ArrowRight" });
    expect(tab("Markdown").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(formatTabList(), { key: "ArrowRight" });
    expect(tab("OPML").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(formatTabList(), { key: "ArrowLeft" });
    expect(tab("Markdown").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps the format tabs around", () => {
    renderDialog();
    fireEvent.keyDown(formatTabList(), { key: "ArrowLeft" });
    expect(tab("OPML").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(formatTabList(), { key: "ArrowRight" });
    expect(tab("JSON").getAttribute("aria-selected")).toBe("true");
  });
});

/* -------------------------------------------------------------------------- */
/* Export                                                                      */
/* -------------------------------------------------------------------------- */

describe("FollowPackDialog — export", () => {
  it("writes the edited title into the JSON preview", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("Follow pack title"), {
      target: { value: "People I trust" },
    });
    const parsed = JSON.parse(exportPreview());
    expect(parsed.title).toBe("People I trust");
    expect(parsed.schema).toBe("asterism.followpack.v1");
  });

  it("writes the edited summary into the JSON preview", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("Follow pack summary"), {
      target: { value: "Tastemakers I keep coming back to" },
    });
    expect(JSON.parse(exportPreview()).summary).toBe("Tastemakers I keep coming back to");
  });

  it("hides the author handle by default", () => {
    renderDialog();
    expect(
      (screen.getByRole("checkbox", { name: "Publish anonymously" }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(exportPreview()).not.toContain("octocat");
  });

  it("publishes the author handle when the anonymous switch is off", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("checkbox", { name: "Publish anonymously" }));
    expect(exportPreview()).toContain("octocat");
    expect(JSON.parse(exportPreview()).authorHandle).toBe("octocat");
  });

  it("offers three output formats", () => {
    renderDialog();
    expect(within(formatTabList()).getAllByRole("tab").map((el) => el.textContent)).toEqual([
      "JSON",
      "Markdown",
      "OPML",
    ]);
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

  it("downloads the pack as an asterism follow pack file", () => {
    renderDialog({ defaultTitle: "People I trust" });
    fireEvent.click(button("Download pack"));
    expect(downloads).toHaveBeenCalledTimes(1);
    const options = downloads.mock.calls[0][0];
    expect(options.filename).toBe("people-i-trust.asterism-followpack.json");
    expect(options.mimeType).toContain("application/json");
    expect(JSON.parse(options.content).title).toBe("People I trust");
  });

  it("downloads the Markdown preview as a markdown file", () => {
    renderDialog({ defaultTitle: "People I trust" });
    fireEvent.click(tab("Markdown"));
    fireEvent.click(button("Download pack"));
    expect(downloads.mock.calls[0][0].filename).toBe("people-i-trust.md");
  });

  it("downloads the OPML preview as an opml file", () => {
    renderDialog({ defaultTitle: "People I trust" });
    fireEvent.click(tab("OPML"));
    fireEvent.click(button("Download pack"));
    expect(downloads.mock.calls[0][0].filename).toBe("people-i-trust.opml");
    expect(downloads.mock.calls[0][0].mimeType).toContain("xml");
  });

  it("refuses to export an empty list", () => {
    renderDialog({ curators: [] });
    expect(screen.getByText(/No tastemaker selected yet/)).toBeTruthy();
    expect(button("Copy pack").disabled).toBe(true);
    expect(button("Download pack").disabled).toBe(true);
  });

  it("keeps the format panel mounted even with an empty list", () => {
    renderDialog({ curators: [] });
    const panel = document.getElementById("follow-pack-format-panel");
    expect(panel).not.toBeNull();
    expect(panel!.getAttribute("role")).toBe("tabpanel");
    for (const name of ["JSON", "Markdown", "OPML"]) {
      expect(tab(name).getAttribute("aria-controls")).toBe("follow-pack-format-panel");
    }
  });

  it("uses the caller builder when one is given", () => {
    const onBuildExport = vi.fn(
      (options: { title: string; summary: string; includeAuthorHandle: boolean; format: string }) =>
        "CUSTOM:" + options.title + ":" + options.format,
    );
    renderDialog({ onBuildExport, defaultTitle: "Ignored" });
    expect(exportPreview()).toBe("CUSTOM:Ignored:json");
    expect(onBuildExport).toHaveBeenCalledTimes(1);
  });

  it("keeps the preview focusable and horizontally scrollable", () => {
    renderDialog();
    const preview = screen.getByTestId("follow-pack-export-preview");
    expect(preview.getAttribute("tabindex")).toBe("0");
    expect(preview.getAttribute("role")).toBe("region");
    expect(preview.className).toContain("overflow-x-auto");
  });

  it("counts the tastemakers carried by the pack", () => {
    renderDialog();
    expect(dialog().textContent).toContain("This pack carries 3 tastemakers");
  });

  it("renders the preview as text, never as markup", () => {
    renderDialog({
      defaultTitle: "<b>bold</b> title",
      curators: [{ login: "ada", displayName: "<script>alert(1)</script>" }],
    });
    expect(exportPreview()).toContain("<b>bold</b> title");
    expect(dialog().querySelector("script")).toBeNull();
    expect(dialog().querySelector("b")).toBeNull();
  });

  it("keeps markup inert in the JSON preview", () => {
    renderDialog({ curators: [{ login: "ada", displayName: "<img src=x onerror=alert(1)>" }] });
    // The payload stays data: it is never parsed as markup.
    expect(exportPreview()).toContain("<img src=x onerror=alert(1)>");
    expect(dialog().querySelector("img")).toBeNull();
    expect(dialog().querySelector("script")).toBeNull();
  });

  it("escapes quotes in the JSON preview", () => {
    renderDialog({ curators: [{ login: "ada", displayName: 'He said "hi"' }] });
    expect(exportPreview()).toContain('\\"hi\\"');
  });

  it("escapes markup in the OPML preview", () => {
    renderDialog({ curators: [{ login: "ada", displayName: "<img src=x onerror=alert(1)>" }] });
    fireEvent.click(tab("OPML"));
    expect(exportPreview()).toContain("&lt;img");
    expect(exportPreview()).not.toContain("<img");
  });

  it("neutralises a dangerous URL scheme in the Markdown preview", () => {
    renderDialog({ curators: [{ login: "ada", pitch: "javascript:alert(1)" }] });
    fireEvent.click(tab("Markdown"));
    expect(exportPreview()).toContain("javascript&#58;");
    expect(exportPreview()).not.toContain("javascript:alert(1)");
  });
});

/* -------------------------------------------------------------------------- */
/* Export limit                                                                */
/* -------------------------------------------------------------------------- */

describe("FollowPackDialog — export limit", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ login: `user-${index}` }));
  const notice = () => screen.queryByTestId("follow-pack-export-limit");

  it("stays quiet while everything fits", () => {
    renderDialog({ curators: many(FOLLOW_PACK_MAX_CURATORS) });
    expect(notice()).toBeNull();
    expect(button("Download pack").hasAttribute("aria-describedby")).toBe(false);
  });

  it("appears from the first tastemaker that is left out", () => {
    renderDialog({ curators: many(FOLLOW_PACK_MAX_CURATORS + 1) });
    expect(notice()?.textContent).toContain("first 500 of 501 tastemakers");
  });

  it("reports the number the pack really carries", () => {
    renderDialog({ curators: many(1234) });
    expect(JSON.parse(exportPreview()).curators).toHaveLength(500);
    expect(notice()?.textContent).toContain("500 of 1,234");
  });

  it.each([
    ["zh-TW", "本次匯出前 500 位，總計 1,234 位"],
    ["zh-CN", "本次导出前 500 个，总计 1,234 个"],
    ["en", "the first 500 of 1,234 tastemakers"],
    ["ja", "全 1,234 件のうち先頭の 500 件"],
    ["ko", "전체 1,234개 중 처음 500개"],
  ] as const)("explains the limit in %s", (locale, text) => {
    renderDialog({ locale, curators: many(1234) });
    expect(notice()?.textContent).toContain(text);
    expect(notice()?.textContent).not.toMatch(/[{}]/);
  });

  it("ignores duplicates and malformed logins", () => {
    const curators = [
      ...many(FOLLOW_PACK_MAX_CURATORS),
      { login: "USER-1" },
      { login: "not a login" },
    ];
    expect(countFollowPackCurators(curators)).toBe(FOLLOW_PACK_MAX_CURATORS);
    renderDialog({ curators });
    expect(notice()).toBeNull();
  });

  it("describes the export buttons without interrupting as an alert", () => {
    renderDialog({ curators: many(501) });
    for (const name of ["Copy pack", "Download pack"]) {
      expect(button(name).getAttribute("aria-describedby")).toBe(notice()!.id);
    }
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Import                                                                      */
/* -------------------------------------------------------------------------- */

describe("FollowPackDialog — import", () => {
  it("previews the difference of a pasted pack", () => {
    renderDialog({ initialTab: "import" });
    paste(JSON.stringify(SUCCESS.pack));
    const stats = screen.getByRole("group", { name: "Import difference" });
    expect(stats.textContent).toContain("New");
    expect(stats.textContent).toContain("Already following");
    expect(stats.textContent).toContain("Skipped invalid");
    expect(stats.textContent).toContain("Skipped duplicate");
    expect(screen.getByText("ada")).toBeTruthy();
  });

  it("passes the pasted text to the preview callback", () => {
    const onPreviewImport = vi.fn((_raw: string) => SUCCESS);
    renderDialog({ initialTab: "import", onPreviewImport });
    paste("  " + JSON.stringify(SUCCESS.pack) + "  ");
    expect(onPreviewImport).toHaveBeenCalledTimes(1);
    expect(onPreviewImport.mock.calls[0][0]).toBe(JSON.stringify(SUCCESS.pack));
  });

  it("lists the new tastemakers with their focus areas", () => {
    renderDialog({
      initialTab: "import",
      onPreviewImport: () => ({
        ...SUCCESS,
        newCurators: [
          {
            login: "a-very-long-tastemaker-login-name",
            displayName: "A Very Long Display Name",
            focusAreas: ["compilers"],
            pitch: "Writes the best changelogs.",
          },
        ],
      }),
    });
    paste("{}");
    const entry = screen.getByTitle("a-very-long-tastemaker-login-name");
    expect(entry.className).toContain("min-w-0");
    expect(entry.textContent).toContain("compilers");
    expect(entry.textContent).toContain("Writes the best changelogs.");
  });

  it("disables the confirm button when nothing would be added", () => {
    renderDialog({
      initialTab: "import",
      onPreviewImport: () => ({
        ...SUCCESS,
        stats: { ...SUCCESS.stats, newCount: 0 },
        newCurators: [],
      }),
    });
    paste("{}");
    expect(button("Confirm import").disabled).toBe(true);
    expect(screen.getByText(/already on your following list/)).toBeTruthy();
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
    ["empty_curators", /no tastemaker to import/],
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
    const input = document.getElementById("follow-pack-import-file") as HTMLInputElement;
    const big = new File([new Uint8Array(FOLLOW_PACK_MAX_BYTES + 1)], "big.json", {
      type: "application/json",
    });
    fireEvent.change(input, { target: { files: [big] } });
    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toMatch(/larger than the 2 MiB limit/);
    expect(importArea().value).toBe("");
  });

  it("reads a shared .json file into the paste area", async () => {
    renderDialog({ initialTab: "import" });
    const input = document.getElementById("follow-pack-import-file") as HTMLInputElement;
    const file = new File([JSON.stringify(SUCCESS.pack)], "pack.json", { type: "application/json" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(importArea().value).toContain("asterism.followpack.v1"));
    expect(screen.getByText("ada")).toBeTruthy();
  });

  it("rejects a pasted payload larger than 2 MiB without calling the engine", () => {
    const onPreviewImport = vi.fn(() => SUCCESS);
    renderDialog({ initialTab: "import", onPreviewImport });
    paste("x".repeat(FOLLOW_PACK_MAX_BYTES + 1));
    expect(onPreviewImport).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/larger than the 2 MiB limit/);
  });

  it("survives a preview callback that throws", () => {
    renderDialog({
      initialTab: "import",
      onPreviewImport: () => {
        throw new Error("boom");
      },
    });
    paste("{}");
    expect(screen.getByRole("alert").textContent).toMatch(/invalid structure/);
  });
});

/* -------------------------------------------------------------------------- */
/* Locales                                                                     */
/* -------------------------------------------------------------------------- */

describe("FollowPackDialog — locales", () => {
  it.each([
    ["zh-TW", "開源伯樂包工作室"],
    ["zh-CN", "开源伯乐包工作室"],
    ["en", "Follow pack studio"],
    ["ja", "フォローパック工房"],
    ["ko", "팔로우 팩 스튜디오"],
  ] as const)("speaks %s", (locale, title) => {
    renderDialog({ locale });
    expect(dialog().getAttribute("aria-label")).toBe(title);
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolveFollowPackLocale("fr-FR")).toBe("en");
    expect(resolveFollowPackLocale(undefined)).toBe("en");
    renderDialog({ locale: "fr-FR" });
    expect(dialog().getAttribute("aria-label")).toBe("Follow pack studio");
  });

  it("resolves every locale to a complete string table", () => {
    const expected = Object.keys(FOLLOW_PACK_STRINGS.en).sort();
    for (const locale of FOLLOW_PACK_LOCALES) {
      expect(Object.keys(FOLLOW_PACK_STRINGS[locale]).sort()).toEqual(expected);
      expect(Object.keys(FOLLOW_PACK_STRINGS[locale].errors).sort()).toEqual(
        Object.keys(FOLLOW_PACK_STRINGS.en.errors).sort(),
      );
    }
  });

  it("keeps the five error codes in every locale", () => {
    for (const locale of FOLLOW_PACK_LOCALES) {
      expect(Object.keys(FOLLOW_PACK_STRINGS[locale].errors).sort()).toEqual([
        "empty_curators",
        "invalid_json",
        "invalid_structure",
        "too_large",
        "unsupported_schema",
      ]);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

describe("FollowPackDialog — helpers", () => {
  it("builds a document that matches the core schema", () => {
    const document = buildFollowPackDocument({
      title: "  Picks  ",
      summary: "",
      includeAuthorHandle: true,
      format: "json",
      authorHandle: "octocat",
      curators: CURATORS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    expect(document.schema).toBe("asterism.followpack.v1");
    expect(document.title).toBe("Picks");
    expect(document.summary).toBeUndefined();
    expect(document.authorHandle).toBe("octocat");
    expect(document.curators).toHaveLength(3);
  });

  it("drops the author handle when the pack is anonymous", () => {
    const document = buildFollowPackDocument({
      title: "Picks",
      summary: "",
      includeAuthorHandle: false,
      format: "json",
      authorHandle: "octocat",
      curators: CURATORS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    expect(document.authorHandle).toBeUndefined();
  });

  it("rejects malformed logins and de-duplicates", () => {
    const curators = normalizeFollowPackCurators([
      { login: "ada" },
      { login: "ADA" },
      { login: "not a login" },
      { login: "--double" },
      { login: "settings" },
    ]);
    expect(curators.map((curator) => curator.login)).toEqual(["ada"]);
  });

  it("validates a login against the GitHub rules", () => {
    expect(isValidFollowPackLogin("ada")).toBe(true);
    expect(isValidFollowPackLogin("-ada")).toBe(false);
    expect(isValidFollowPackLogin("ada--lovelace")).toBe(false);
    expect(isValidFollowPackLogin("settings")).toBe(false);
    expect(isValidFollowPackLogin(42)).toBe(false);
  });

  it("masks credential shapes in public text", () => {
    expect(sanitizeFollowPackText("token ghp_abcdefghijklmnopqrstuvwx", 200)).toContain(
      "[REDACTED]",
    );
    expect(sanitizeFollowPackText("plain text", 200)).toBe("plain text");
  });

  it("serializes JSON with two spaces and one trailing newline", () => {
    const document = buildFollowPackDocument({
      title: "Picks",
      summary: "",
      includeAuthorHandle: true,
      format: "json",
      authorHandle: "octocat",
      curators: CURATORS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const json = serializeFollowPackJson(document);
    expect(json.endsWith("\n")).toBe(true);
    expect(json).toContain('\n  "schema": "asterism.followpack.v1"');
  });

  it("serializes Markdown with a title and one entry per tastemaker", () => {
    const document = buildFollowPackDocument({
      title: "Picks",
      summary: "A short note",
      includeAuthorHandle: true,
      format: "markdown",
      authorHandle: "octocat",
      curators: CURATORS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const markdown = serializeFollowPackMarkdown(document);
    expect(markdown.startsWith("# Picks\n")).toBe(true);
    expect(markdown).toContain("Shared by @octocat");
    expect(markdown).toContain("3 tastemakers");
    expect(markdown).toContain("- [ada](https://github.com/ada)");
  });

  it("serializes OPML 2.0 with one outline per tastemaker", () => {
    const document = buildFollowPackDocument({
      title: "Picks",
      summary: "",
      includeAuthorHandle: true,
      format: "opml",
      authorHandle: "octocat",
      curators: CURATORS,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const opml = serializeFollowPackOpml(document);
    expect(opml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(opml).toContain('<opml version="2.0">');
    expect(opml).toContain('xmlUrl="https://github.com/ada.atom"');
    expect(opml).toContain('htmlUrl="https://github.com/ada"');
  });

  it("escapes markup in the OPML form", () => {
    const document = buildFollowPackDocument({
      title: "<script>alert(1)</script>",
      summary: "",
      includeAuthorHandle: true,
      format: "opml",
      curators: [{ login: "ada", displayName: "<img src=x>" }],
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const opml = serializeFollowPackOpml(document);
    expect(opml).not.toContain("<script>");
    expect(opml).not.toContain("<img");
    expect(opml).toContain("&lt;script&gt;");
    expect(opml).toContain("&lt;img");
  });

  it("renders the export with the requested format", () => {
    const context = {
      title: "Picks",
      summary: "",
      includeAuthorHandle: true,
      format: "markdown" as const,
      authorHandle: "octocat",
      curators: CURATORS,
      createdAt: "2026-12-01T00:00:00.000Z",
    };
    expect(renderFollowPackExport(context).startsWith("# Picks")).toBe(true);
    expect(renderFollowPackExport({ ...context, format: "json" }).startsWith("{")).toBe(true);
    expect(renderFollowPackExport({ ...context, format: "opml" }).startsWith("<?xml")).toBe(true);
  });

  it("names the downloaded file after the title and the format", () => {
    expect(followPackFilename("My CLI picks", "json")).toBe(
      "my-cli-picks.asterism-followpack.json",
    );
    expect(followPackFilename("My CLI picks", "markdown")).toBe("my-cli-picks.md");
    expect(followPackFilename("My CLI picks", "opml")).toBe("my-cli-picks.opml");
    expect(followPackFilename("", "json")).toBe("follow-pack.asterism-followpack.json");
  });

  it("detects a payload over the 2 MiB limit", () => {
    expect(isFollowPackTooLarge("x".repeat(FOLLOW_PACK_MAX_BYTES + 1))).toBe(true);
    expect(isFollowPackTooLarge("x".repeat(10))).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Accessibility                                                               */
/* -------------------------------------------------------------------------- */

describe("FollowPackDialog — accessibility", () => {
  it("never renders markup from data", () => {
    const source = readComponentSource();
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toContain("innerHTML");
    expect(source).not.toContain("eval(");
  });

  it("keeps every visible button label inside its accessible name", () => {
    renderDialog();
    const buttons = Array.from(dialog().querySelectorAll("button"));
    const labelled = buttons.filter((el) => (el.textContent ?? "").trim().length > 0);
    expect(labelled.length).toBeGreaterThan(3);
    for (const el of labelled) {
      const visible = (el.textContent ?? "").trim();
      expect(accessibleName(el), `"${visible}" must name itself`).toContain(visible);
    }
  });

  it("gives the icon-only close button an accessible name", () => {
    renderDialog();
    const close = screen.getByRole("button", { name: "Close follow pack studio" });
    expect(close.getAttribute("aria-label")).toBe("Close follow pack studio");
  });

  it("never overflows a 390px viewport", () => {
    renderDialog();
    const panel = dialog();
    expect(panel.className).toContain("w-full");
    expect(panel.className).toContain("max-w-[720px]");
    expect(panel.className).toContain("overflow-hidden");
    const preview = screen.getByTestId("follow-pack-export-preview");
    expect(preview.className).toContain("max-w-full");
    expect(preview.className).toContain("overflow-x-auto");
  });

  it("keeps the scrollable preview reachable by keyboard", () => {
    renderDialog();
    const preview = screen.getByTestId("follow-pack-export-preview");
    expect(preview.getAttribute("tabindex")).toBe("0");
    preview.focus();
    expect(document.activeElement).toBe(preview);
  });
});
