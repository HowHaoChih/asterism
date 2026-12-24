// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSbomInventory, formatSbom, type SbomDependencyInput } from "@asterism/core";
import {
  SBOM_PREVIEW_LINES,
  SBOM_STUDIO_STRINGS,
  SbomStudioModal,
  type SbomStudioModalProps,
} from "../src/components/SbomStudioModal";
import * as download from "../src/lib/download";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const SOURCE = readFileSync(resolve(__dirname, "../src/components/SbomStudioModal.tsx"), "utf8");

const npm = (name: string, license?: string, more: Partial<SbomDependencyInput> = {}): SbomDependencyInput => ({
  name,
  versionSpec: "1.0.0",
  ecosystem: "npm",
  section: "dependencies",
  ...(license && { library: { fullName: `acme/${name}`, license } }),
  ...more,
});
const inventory = buildSbomInventory(
  [
    npm("react", "MIT"),
    npm("vite", "MIT"),
    npm("old", "ISC", { library: { fullName: "acme/old", license: "ISC", archived: true } }),
    npm("vitest", undefined, { section: "devDependencies", versionSpec: "^5.0.0" }),
  ],
  { projectName: "Demo App" },
);

const onClose = vi.fn();
const show = (props: Partial<SbomStudioModalProps> = {}) =>
  render(<SbomStudioModal open locale="en" inventory={inventory} onClose={onClose} {...props} />);
const tab = (name: string) => screen.getByRole("tab", { name });
const preview = () => screen.getByTestId("sbom-studio-preview").textContent;
const status = () => screen.getByTestId("sbom-studio-status").textContent;
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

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

describe("SBOM studio", () => {
  it("is a named modal dialog that renders nothing while closed", () => {
    const { rerender } = show({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<SbomStudioModal open locale="en" inventory={inventory} onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "SBOM export" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("closes from Escape, the button and the backdrop", () => {
    show();
    press("Escape");
    fireEvent.click(screen.getByRole("button", { name: "Close SBOM export" }));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("sums up components and licenses", () => {
    show();
    expect(screen.getByTestId("sbom-studio-intro").textContent).toContain("Demo App");
    const stats = [...screen.getByTestId("sbom-studio-stats").children].map((item) => item.textContent);
    expect(stats).toEqual(["Components4", "Runtime3", "Development1", "Exact versions3", "Archived1"]);
    const licenses = within(screen.getByTestId("sbom-studio-licenses")).getAllByRole("listitem");
    expect(licenses.map((item) => item.textContent)).toEqual(["MIT 2", "ISC 1", "Unknown 1"]);
    expect(screen.getByTestId("sbom-studio-notes").textContent).toContain("matched by package name");
  });

  it("names the six most common licenses and counts the others", () => {
    const names = ["MIT", "ISC", "Zlib", "0BSD", "X11", "NCSA", "Vim", "curl"];
    show({ inventory: buildSbomInventory(names.map((license, i) => npm(`p${i}`, license))) });
    const licenses = within(screen.getByTestId("sbom-studio-licenses")).getAllByRole("listitem");
    expect(licenses).toHaveLength(7);
    expect(licenses[6].textContent).toBe("2 more");
  });

  it("switches formats by click and with the arrow, Home and End keys", () => {
    show();
    expect(screen.getByRole("tablist", { name: "SBOM format" })).toBeTruthy();
    expect(preview()).toContain('"bomFormat": "CycloneDX"');
    fireEvent.click(tab("SPDX"));
    expect(preview()).toContain("SPDXVersion: SPDX-2.3");
    tab("SPDX").focus();
    for (const [key, name] of [
      ["ArrowRight", "Markdown"],
      ["ArrowRight", "CycloneDX"],
      ["ArrowLeft", "Markdown"],
      ["Home", "CycloneDX"],
      ["End", "Markdown"],
    ]) {
      press(key);
      expect(document.activeElement).toBe(tab(name));
      expect(tab(name).getAttribute("aria-selected")).toBe("true");
      expect(screen.getAllByRole("tab").filter((item) => item.tabIndex === 0)).toEqual([tab(name)]);
      expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(tab(name).id);
    }
    expect(preview()).toContain("# Software bill of materials");
  });

  it("copies the format on screen and forgets the message with the next one", async () => {
    show();
    fireEvent.click(tab("SPDX"));
    fireEvent.click(screen.getByRole("button", { name: "Copy SPDX" }));
    await waitFor(() => expect(status()).toBe("Copied to the clipboard."));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(formatSbom(inventory, "spdx"));
    fireEvent.click(tab("Markdown"));
    expect(status()).toBe("");
  });

  it("says when copying failed, also without a clipboard, and keeps the message", async () => {
    vi.useFakeTimers();
    writeText.mockRejectedValue(new Error("denied"));
    show();
    fireEvent.click(screen.getByTestId("sbom-studio-copy"));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(status()).toContain("Could not copy.");
    cleanup();
    setClipboard(undefined);
    show();
    fireEvent.click(screen.getByTestId("sbom-studio-copy"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(status()).toContain("Could not copy.");
  });

  it("downloads each format under a safe name", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    show();
    for (const [name, format, filename, mimeType] of [
      ["CycloneDX", "cyclonedx", "sbom-demo-app.cdx.json", "application/json"],
      ["SPDX", "spdx", "sbom-demo-app.spdx", "text/plain"],
      ["Markdown", "markdown", "sbom-demo-app.md", "text/markdown"],
    ] as const) {
      fireEvent.click(tab(name));
      fireEvent.click(screen.getByRole("button", { name: `Download ${name}` }));
      expect(save).toHaveBeenLastCalledWith({
        filename,
        content: formatSbom(inventory, format, "en"),
        mimeType: `${mimeType};charset=utf-8`,
      });
      expect(status()).toBe(`Downloaded ${filename}.`);
    }
  });

  it("previews the start of a long document but copies all of it", async () => {
    const long = buildSbomInventory(Array.from({ length: 300 }, (_, i) => npm(`p${i}`)));
    show({ inventory: long });
    expect(preview()!.split("\n")).toHaveLength(SBOM_PREVIEW_LINES);
    expect(screen.getByTestId("sbom-studio-cut").textContent).toContain(`first ${SBOM_PREVIEW_LINES} of`);
    fireEvent.click(screen.getByTestId("sbom-studio-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(formatSbom(long, "cyclonedx")));
  });

  it("stays calm without components and offers nothing to export", () => {
    show({ inventory: buildSbomInventory([]) });
    expect(screen.getByTestId("sbom-studio-empty").textContent).toBe(SBOM_STUDIO_STRINGS.en.empty);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows hostile names as text", () => {
    show({ inventory: buildSbomInventory([npm("<img src=x onerror=alert(1)>")]) });
    expect(screen.getByRole("dialog").querySelector("img")).toBeNull();
    expect(preview()).toContain("<img src=x onerror=alert(1)>");
    expect(SOURCE).not.toContain("dangerouslySetInnerHTML");
  });

  it("takes every color from the design tokens", () => {
    expect(SOURCE).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i);
  });

  it("speaks five languages, and English for any other", () => {
    const text = (locale: string) => {
      const { unmount } = show({ locale });
      fireEvent.click(tab("Markdown"));
      const dialog = screen.getByRole("dialog");
      const result = { lang: dialog.parentElement!.lang, text: dialog.textContent };
      unmount();
      return result;
    };
    const keys = Object.keys(SBOM_STUDIO_STRINGS.en).sort();
    const seen = LOCALES.map((locale) => {
      expect(Object.keys(SBOM_STUDIO_STRINGS[locale]).sort()).toEqual(keys);
      const result = text(locale);
      expect(result.lang).toBe(locale);
      return result.text;
    });
    expect(new Set(seen).size).toBe(LOCALES.length);
    expect(text("fr")).toEqual({ lang: "en", text: seen[2] });
  });
});
