// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLicenseNotices,
  filterLicenseNotices,
  formatLicenseNotices,
  type LicenseNoticeProjectInput,
} from "@asterism/core";
import {
  LICENSE_NOTICE_PREVIEW_LINES,
  LICENSE_NOTICE_STRINGS,
  LicenseNoticeModal,
  type LicenseNoticeModalProps,
} from "../src/components/LicenseNoticeModal";
import * as download from "../src/lib/download";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const SOURCE = readFileSync(resolve(__dirname, "../src/components/LicenseNoticeModal.tsx"), "utf8");

const project = (fullName: string, license?: string, description = ""): LicenseNoticeProjectInput => ({
  fullName,
  license,
  description,
});
const inventory = buildLicenseNotices([
  project("facebook/react", "MIT", "UI library"),
  project("vitejs/vite", "MIT"),
  project("apache/arrow", "Apache-2.0"),
  project("gnu/bash", "GPL-3.0"),
  project("no/license"),
]);
const permissiveOnly = buildLicenseNotices([project("a/b", "MIT")]);

const onClose = vi.fn();
const show = (props: Partial<LicenseNoticeModalProps> = {}) =>
  render(<LicenseNoticeModal open locale="en" inventory={inventory} onClose={onClose} {...props} />);
const tab = (name: string) => screen.getByRole("tab", { name });
const filter = (id: string) => screen.getByTestId<HTMLButtonElement>(`license-notice-filter-${id}`);
const preview = () => screen.getByTestId("license-notice-preview").textContent;
const status = () => screen.getByTestId("license-notice-status").textContent;
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
const items = (testId: string) =>
  within(screen.getByTestId(testId)).getAllByRole("listitem").map((item) => item.textContent);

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

describe("third-party notices dialog", () => {
  it("is a named modal dialog that renders nothing while closed", () => {
    const { rerender } = show({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<LicenseNoticeModal open locale="en" inventory={inventory} onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Third-party notices" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("closes from Escape, the button and the backdrop", () => {
    show();
    press("Escape");
    fireEvent.click(screen.getByRole("button", { name: "Close third-party notices" }));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("sums up projects and licenses and names what needs a decision", () => {
    show();
    const stats = [...screen.getByTestId("license-notice-stats").children].map((item) => item.textContent);
    expect(stats).toEqual(["Projects5", "Licenses3", "Permissive3", "Copyleft1", "Unknown or other1"]);
    expect(items("license-notice-licenses")).toEqual(["MIT 2", "Apache-2.0 1", "GPL-3.0 1", "Unknown license 1"]);
    const cautions = items("license-notice-cautions");
    expect(cautions).toHaveLength(3);
    expect(cautions[0]).toContain("1 project has a copyleft license");
    expect(cautions[1]).toContain("1 project has no license data");
    expect(cautions[2]).toContain("GitHub does not report copyright lines");

    cleanup();
    show({ inventory: permissiveOnly });
    expect(items("license-notice-cautions")[0]).toBe("This list has no copyleft or unknown licenses.");
  });

  it("names the six most common licenses and counts the others", () => {
    const ids = ["MIT", "ISC", "Zlib", "0BSD", "X11", "NCSA", "Vim", "curl"];
    show({ inventory: buildLicenseNotices(ids.map((license, i) => project(`a/p${i}`, license))) });
    const shown = items("license-notice-licenses");
    expect(shown).toHaveLength(7);
    expect(shown[6]).toBe("2 more");
  });

  it("switches formats by click and with the arrow, Home and End keys", () => {
    show();
    expect(screen.getByRole("tablist", { name: "File format" })).toBeTruthy();
    expect(preview()).toContain("## MIT License (`MIT`)");
    fireEvent.click(tab("Plain text"));
    expect(preview()).toContain("MIT License (MIT) - Permissive: 2");
    tab("Plain text").focus();
    for (const [key, name] of [
      ["ArrowRight", "Markdown"],
      ["ArrowLeft", "Plain text"],
      ["Home", "Markdown"],
      ["End", "Plain text"],
    ]) {
      press(key!);
      expect(document.activeElement).toBe(tab(name!));
      expect(tab(name!).getAttribute("aria-selected")).toBe("true");
      expect(screen.getAllByRole("tab").filter((item) => item.tabIndex === 0)).toEqual([tab(name!)]);
      expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(tab(name!).id);
    }
  });

  it("filters the file by license type with pressed buttons", async () => {
    show();
    const group = within(screen.getByRole("group", { name: "Filter by license type" }));
    const buttons = group.getAllByRole("button");
    expect(buttons.map((item) => item.textContent)).toEqual([
      "All5",
      "Permissive3",
      "Copyleft1",
      "Unknown or other1",
    ]);
    const pressed = () => buttons.map((item) => item.getAttribute("aria-pressed"));
    expect(pressed()).toEqual(["true", "false", "false", "false"]);

    fireEvent.click(filter("copyleft"));
    expect(pressed()).toEqual(["false", "false", "true", "false"]);
    expect(preview()).toContain("gnu/bash");
    expect(preview()).toContain("Only the type “Copyleft”: 1 of 5 projects.");
    expect(preview()).not.toContain("facebook/react");
    // The summary is still about the whole view.
    expect(screen.getByTestId("license-notice-stats").textContent).toContain("Projects5");

    // The filter survives a change of the format, and the copy is what the preview shows.
    fireEvent.click(tab("Plain text"));
    fireEvent.click(screen.getByRole("button", { name: "Copy Plain text" }));
    await waitFor(() => expect(status()).toBe("Copied to the clipboard."));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      formatLicenseNotices(filterLicenseNotices(inventory, "copyleft"), "text", "en"),
    );

    fireEvent.click(filter("unknown"));
    expect(status()).toBe("");
    expect(preview()).toContain("no/license");
  });

  it("stays calm when a type has no projects", () => {
    show({ inventory: permissiveOnly });
    fireEvent.click(filter("copyleft"));
    expect(screen.getByTestId("license-notice-empty-filter").textContent).toBe("No projects of this type.");
    expect(screen.queryByTestId("license-notice-preview")).toBeNull();
    expect(screen.getByTestId<HTMLButtonElement>("license-notice-copy").disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>("license-notice-download").disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(filter("all"));
    expect(preview()).toContain("a/b");
  });

  it("stays calm without projects and offers nothing to export", () => {
    show({ inventory: buildLicenseNotices([]) });
    expect(screen.getByTestId("license-notice-empty").textContent).toBe(LICENSE_NOTICE_STRINGS.en.empty);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("copies the format on screen and forgets the message with the next one", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Copy Markdown" }));
    await waitFor(() => expect(status()).toBe("Copied to the clipboard."));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(formatLicenseNotices(inventory, "markdown", "en"));
    fireEvent.click(tab("Plain text"));
    expect(status()).toBe("");
  });

  it("says when copying failed, also without a clipboard, and keeps the message", async () => {
    vi.useFakeTimers();
    writeText.mockRejectedValue(new Error("denied"));
    show();
    fireEvent.click(screen.getByTestId("license-notice-copy"));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(status()).toContain("Could not copy.");
    cleanup();
    setClipboard(undefined);
    show();
    fireEvent.click(screen.getByTestId("license-notice-copy"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(status()).toContain("Could not copy.");
  });

  it("downloads each format under its usual name", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    show();
    for (const [name, format, extension, mimeType] of [
      ["Markdown", "markdown", ".md", "text/markdown"],
      ["Plain text", "text", ".txt", "text/plain"],
    ] as const) {
      fireEvent.click(tab(name));
      fireEvent.click(screen.getByRole("button", { name: `Download ${extension}` }));
      const filename = `THIRD_PARTY_NOTICES${extension}`;
      expect(save).toHaveBeenLastCalledWith({
        filename,
        content: formatLicenseNotices(inventory, format, "en"),
        mimeType: `${mimeType};charset=utf-8`,
      });
      expect(status()).toBe(`Downloaded ${filename}.`);
    }
  });

  it("previews the start of a long file but copies all of it", async () => {
    const long = buildLicenseNotices(Array.from({ length: 600 }, (_, i) => project(`a/p${i}`, "MIT")));
    show({ inventory: long });
    expect(preview()!.split("\n")).toHaveLength(LICENSE_NOTICE_PREVIEW_LINES);
    expect(screen.getByTestId("license-notice-cut").textContent).toContain(
      `first ${LICENSE_NOTICE_PREVIEW_LINES} of`,
    );
    fireEvent.click(screen.getByTestId("license-notice-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(formatLicenseNotices(long, "markdown", "en")));
  });

  it("shows hostile text as text", () => {
    show({ inventory: buildLicenseNotices([project("a/b", "MIT", "<img src=x onerror=alert(1)>")]) });
    fireEvent.click(tab("Plain text"));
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
      const dialog = screen.getByRole("dialog");
      const result = { lang: dialog.parentElement!.lang, text: dialog.textContent };
      unmount();
      return result;
    };
    const keys = Object.keys(LICENSE_NOTICE_STRINGS.en).sort();
    const seen = LOCALES.map((locale) => {
      expect(Object.keys(LICENSE_NOTICE_STRINGS[locale]).sort()).toEqual(keys);
      const result = text(locale);
      expect(result.lang).toBe(locale);
      return result.text;
    });
    expect(new Set(seen).size).toBe(LOCALES.length);
    expect(text("fr")).toEqual({ lang: "en", text: seen[2] });
  });
});
