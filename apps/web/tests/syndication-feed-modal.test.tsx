// @vitest-environment happy-dom
/**
 * Syndication feed studio: the publishing surface of an open-source subscription feed.
 *
 * These tests cover what a curator can see (the three formats, the live preview, the
 * copy and download actions), the safety rules (escaping, key masking, a private note
 * never leaves the app) and the accessibility contract (keyboard tabs, Escape,
 * label-in-name).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SYNDICATION_STUDIO_FILE_EXTENSIONS,
  SYNDICATION_STUDIO_FORMATS,
  SYNDICATION_STUDIO_ITEM_LIMITS,
  SYNDICATION_STUDIO_LOCALES,
  SYNDICATION_STUDIO_MIME_TYPES,
  SYNDICATION_STUDIO_REDACTION,
  SYNDICATION_STUDIO_STRINGS,
  SyndicationFeedModal,
  buildDefaultSyndicationFeed,
  maskSyndicationSecrets,
  prepareSyndicationItems,
  resolveSyndicationLocale,
  syndicationByteLength,
  syndicationFeedFilename,
  type SyndicationFeedBuildRequest,
  type SyndicationFormat,
  type SyndicationStudioItem,
} from "../src/components/SyndicationFeedModal";
import * as download from "../src/lib/download";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const ITEMS: SyndicationStudioItem[] = [
  {
    fullName: "vercel/next.js",
    url: "https://github.com/vercel/next.js",
    title: "Next.js",
    description: "The React framework",
    whyTrending: "A new release landed",
    language: "TypeScript",
    stars: 132000,
    topics: ["framework"],
    curators: ["ada"],
    publishedAt: "2026-03-02T10:00:00.000Z",
  },
  {
    fullName: "rust-lang/rust",
    description: "A systems language",
    language: "Rust",
    stars: 98000,
    curators: ["ada", "bob"],
  },
];

/**
 * Fake credentials are assembled from parts, so that the repository scanners do
 * not read them as real keys.
 */
const FAKE_GHP = ["gh", "p_", "a".repeat(36)].join("");
const FAKE_GITHUB_PAT = ["github", "_pat_", "b".repeat(40)].join("");
const FAKE_SK = ["s", "k-", "c".repeat(28)].join("");
const FAKE_AIZA = ["AI", "za", "d".repeat(33)].join("");
const FAKE_AKIA = ["AK", "IA", "E".repeat(16)].join("");
const FAKE_BEARER = ["Bea", "rer ", "f".repeat(40)].join("");

function renderModal(props: Partial<ComponentProps<typeof SyndicationFeedModal>> = {}) {
  const onClose = props.onClose ?? (() => undefined);
  const view = render(
    <SyndicationFeedModal
      open
      locale="en"
      items={ITEMS}
      onClose={onClose}
      {...props}
    />,
  );
  return { ...view, onClose };
}

function previewText(): string {
  return screen.getByTestId("syndication-feed-code").textContent ?? "";
}

function typeInto(label: RegExp | string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function tabs(): HTMLElement[] {
  return screen.getAllByRole("tab");
}

/** Reads the component source, wherever the runner was started from. */
function readComponentSource(): string {
  const candidates = [
    resolve(process.cwd(), "src/components/SyndicationFeedModal.tsx"),
    resolve(process.cwd(), "apps/web/src/components/SyndicationFeedModal.tsx"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return readFileSync(candidate, "utf8");
  }
  throw new Error("The component source could not be found");
}

/* -------------------------------------------------------------------------- */
/* Opening, closing and the shell                                             */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — shell", () => {
  it("renders nothing while it is closed", () => {
    render(
      <SyndicationFeedModal open={false} items={ITEMS} locale="en" onClose={() => undefined} />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("syndication-feed-modal")).toBeNull();
  });

  it("opens as a modal dialog with an accessible name", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBe("Syndication feed studio");
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    renderModal({ onClose });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes when the close button is pressed", () => {
    const onClose = vi.fn();
    renderModal({ onClose });
    fireEvent.click(screen.getByRole("button", { name: "Close the syndication feed studio" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes when the backdrop is clicked", () => {
    const onClose = vi.fn();
    renderModal({ onClose });
    const dialog = screen.getByRole("dialog");
    dialog.parentElement?.querySelector("[aria-hidden='true']")?.dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("gives every button an explicit type", () => {
    renderModal();
    for (const button of screen.getAllByRole("button")) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the preview a scrollable, focusable code block", () => {
    renderModal();
    const preview = screen.getByTestId("syndication-feed-preview");
    expect(preview.tagName).toBe("PRE");
    expect(preview.getAttribute("tabindex")).toBe("0");
    expect(preview.style.overflowX).toBe("auto");
    expect(preview.querySelector("code")?.textContent ?? "").toContain("vercel/next.js");
  });

  it("shows the item count and the size of the feed inside the preview", () => {
    renderModal();
    const stats = screen.getByTestId("syndication-feed-stats");
    expect(stats.textContent).toContain("Items");
    expect(stats.textContent).toContain("2");
    expect(stats.textContent).toContain("Bytes");
    expect(screen.getByText("Items").nextElementSibling?.textContent).toBe("2");
    expect(Number(screen.getByText("Bytes").nextElementSibling?.textContent)).toBeGreaterThan(0);
  });

  it("shows both safety badges", () => {
    renderModal();
    expect(screen.getByTestId("syndication-feed-safety-note").textContent).toContain(
      "Private notes are never exported",
    );
    expect(screen.getByTestId("syndication-feed-safety-key").textContent).toContain(
      "Keys are masked automatically",
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Formats and keyboard navigation                                            */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — formats", () => {
  it("offers the three open feed formats", () => {
    expect([...SYNDICATION_STUDIO_FORMATS]).toEqual(["jsonfeed", "rss", "atom"]);
  });

  it("marks exactly one format as selected", () => {
    renderModal();
    const selected = tabs().filter((tab) => tab.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0]?.textContent).toBe("JSON Feed 1.1");
  });

  it("keeps a single Tab stop in the format list", () => {
    renderModal();
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
  });

  it("names the format list", () => {
    renderModal();
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe("Feed format");
  });

  it("switches to the RSS preview when the tab is clicked", () => {
    renderModal();
    fireEvent.click(tabs()[1]!);
    expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true");
    expect(previewText()).toContain("<rss");
  });

  it("switches to the Atom preview when the tab is clicked", () => {
    renderModal();
    fireEvent.click(tabs()[2]!);
    expect(tabs()[2]?.getAttribute("aria-selected")).toBe("true");
    expect(previewText()).toContain("<feed");
  });

  it("moves to the next format with ArrowRight", () => {
    renderModal();
    tabs()[0]!.focus();
    fireEvent.keyDown(tabs()[0]!, { key: "ArrowRight" });
    expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs()[1]);
  });

  it("moves to the previous format with ArrowLeft", () => {
    renderModal();
    fireEvent.click(tabs()[1]!);
    tabs()[1]!.focus();
    fireEvent.keyDown(tabs()[1]!, { key: "ArrowLeft" });
    expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first format with Home", () => {
    renderModal();
    fireEvent.click(tabs()[2]!);
    tabs()[2]!.focus();
    fireEvent.keyDown(tabs()[2]!, { key: "Home" });
    expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the last format with End", () => {
    renderModal();
    tabs()[0]!.focus();
    fireEvent.keyDown(tabs()[0]!, { key: "End" });
    expect(tabs()[2]?.getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around at both ends of the format list", () => {
    renderModal();
    fireEvent.click(tabs()[2]!);
    tabs()[2]!.focus();
    fireEvent.keyDown(tabs()[2]!, { key: "ArrowRight" });
    expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("connects every format with its panel", () => {
    renderModal();
    const ids = tabs().map((tab) => tab.getAttribute("aria-controls"));
    expect(new Set(ids).size).toBe(3);
    expect(screen.getByRole("tabpanel").id).toBe(tabs()[0]?.getAttribute("aria-controls"));
  });
});

/* -------------------------------------------------------------------------- */
/* JSON Feed 1.1                                                               */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — JSON Feed 1.1", () => {
  it("previews a JSON Feed 1.1 document", () => {
    renderModal();
    const text = previewText();
    expect(text).toContain('"version": "https://jsonfeed.org/version/1.1"');
    expect(text).toContain('"title"');
    expect(text).toContain("vercel/next.js");
  });

  it("previews a JSON document that parses", () => {
    renderModal();
    const parsed = JSON.parse(previewText()) as {
      version: string;
      title: string;
      items: Array<{ id: string; url: string; title: string }>;
    };
    expect(parsed.version).toBe("https://jsonfeed.org/version/1.1");
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]?.id).toContain("https://");
  });

  it("puts the feed title into the document", () => {
    renderModal();
    typeInto("Feed title", "My open-source picks");
    const parsed = JSON.parse(previewText()) as { title: string };
    expect(parsed.title).toBe("My open-source picks");
  });

  it("puts the feed description into the document", () => {
    renderModal();
    typeInto("Feed description", "A weekly round-up.");
    const parsed = JSON.parse(previewText()) as { description: string };
    expect(parsed.description).toBe("A weekly round-up.");
  });

  it("carries the item URL, the summary and the tags", () => {
    renderModal();
    const parsed = JSON.parse(previewText()) as {
      items: Array<{ url: string; summary?: string; tags?: string[] }>;
    };
    expect(parsed.items[0]?.url).toBe("https://github.com/vercel/next.js");
    expect(parsed.items[0]?.summary).toContain("The React framework");
    expect(parsed.items[0]?.tags).toContain("framework");
  });

  it("sorts the dated items first", () => {
    renderModal();
    const parsed = JSON.parse(previewText()) as { items: Array<{ url: string }> };
    expect(parsed.items[0]?.url).toContain("vercel/next.js");
  });
});

/* -------------------------------------------------------------------------- */
/* RSS 2.0                                                                    */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — RSS 2.0", () => {
  it("previews a RSS 2.0 document", () => {
    renderModal();
    fireEvent.click(tabs()[1]!);
    const text = previewText();
    expect(text).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(text).toContain('<rss version="2.0">');
    expect(text).toContain("<channel>");
    expect(text).toContain("vercel/next.js");
  });

  it("escapes the markup characters of an item", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: "a < b & c > d" }],
    });
    fireEvent.click(tabs()[1]!);
    const text = previewText();
    expect(text).toContain("a &lt; b &amp; c &gt; d");
    expect(text).not.toContain("a < b & c");
  });

  it("escapes the markup characters of the feed title", () => {
    renderModal({ defaultTitle: 'Tom & "Jerry" <tag>' });
    fireEvent.click(tabs()[1]!);
    const text = previewText();
    expect(text).toContain("Tom &amp; &quot;Jerry&quot; &lt;tag&gt;");
    expect(text).not.toContain("<tag>");
  });

  it("removes the control characters XML 1.0 forbids", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: "a\u0000b\u0008c" }],
    });
    fireEvent.click(tabs()[1]!);
    expect(previewText()).not.toContain("\u0000");
  });

  it("writes a pubDate for a dated item", () => {
    renderModal();
    fireEvent.click(tabs()[1]!);
    expect(previewText()).toContain("<pubDate>");
  });
});

/* -------------------------------------------------------------------------- */
/* Atom 1.0                                                                    */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — Atom 1.0", () => {
  it("previews an Atom 1.0 document", () => {
    renderModal();
    fireEvent.click(tabs()[2]!);
    const text = previewText();
    expect(text).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(text).toContain('<feed xmlns="http://www.w3.org/2005/Atom"');
    expect(text).toContain('xml:lang="en"');
    expect(text).toContain("vercel/next.js");
  });

  it("writes the id, the updated stamp and the alternate link of every entry", () => {
    renderModal();
    fireEvent.click(tabs()[2]!);
    const text = previewText();
    expect(text).toContain("<entry>");
    expect(text).toContain("<updated>");
    expect(text).toContain('rel="alternate"');
    expect(text).toContain("<summary");
  });

  it("escapes the markup characters of an item", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: "a < b & c" }],
    });
    fireEvent.click(tabs()[2]!);
    const text = previewText();
    expect(text).toContain("a &lt; b &amp; c");
    expect(text).not.toContain("a < b & c");
  });

  it("writes the subtitle of the feed", () => {
    renderModal({ defaultDescription: "A weekly round-up." });
    fireEvent.click(tabs()[2]!);
    expect(previewText()).toContain("A weekly round-up.");
  });
});

/* -------------------------------------------------------------------------- */
/* The form                                                                    */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — the form", () => {
  it("uses the default title when the field is empty", () => {
    renderModal();
    const parsed = JSON.parse(previewText()) as { title: string };
    expect(parsed.title).toBe("Asterism open-source picks");
  });

  it("keeps the author out of the feed by default", () => {
    renderModal({ defaultAuthorName: "zoe-author" });
    const parsed = JSON.parse(previewText()) as { authors?: Array<{ name: string }> };
    expect(parsed.authors).toBeUndefined();
    expect(previewText()).not.toContain("zoe-author");
  });

  it("hides the author field until the signature is asked for", () => {
    renderModal();
    expect(screen.queryByLabelText("Author name")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByLabelText("Author name")).toBeTruthy();
  });

  it("publishes the author name once the signature is asked for", () => {
    renderModal();
    fireEvent.click(screen.getByRole("checkbox"));
    typeInto("Author name", "zoe-author");
    const parsed = JSON.parse(previewText()) as { authors?: Array<{ name: string }> };
    expect(parsed.authors?.[0]?.name).toBe("zoe-author");
  });

  it("has nothing to publish without an author name", () => {
    renderModal();
    fireEvent.click(screen.getByRole("checkbox"));
    const parsed = JSON.parse(previewText()) as { authors?: Array<{ name: string }> };
    expect(parsed.authors).toBeUndefined();
  });

  it("offers the three item limits", () => {
    expect([...SYNDICATION_STUDIO_ITEM_LIMITS]).toEqual([25, 50, 100]);
    renderModal();
    const options = Array.from(
      screen.getByLabelText("Item limit").querySelectorAll("option"),
    ).map((option) => option.value);
    expect(options).toEqual(["25", "50", "100"]);
  });

  it("limits the feed to 25 items by default", () => {
    const many: SyndicationStudioItem[] = Array.from({ length: 60 }, (_, index) => ({
      fullName: `acme/project-${index}`,
    }));
    renderModal({ items: many });
    const parsed = JSON.parse(previewText()) as { items: unknown[] };
    expect(parsed.items).toHaveLength(25);
  });

  it("raises the limit to 50 when the curator asks for it", () => {
    const many: SyndicationStudioItem[] = Array.from({ length: 60 }, (_, index) => ({
      fullName: `acme/project-${index}`,
    }));
    renderModal({ items: many });
    fireEvent.change(screen.getByLabelText("Item limit"), { target: { value: "50" } });
    const parsed = JSON.parse(previewText()) as { items: unknown[] };
    expect(parsed.items).toHaveLength(50);
  });

  it("raises the limit to 100 when the curator asks for it", () => {
    const many: SyndicationStudioItem[] = Array.from({ length: 120 }, (_, index) => ({
      fullName: `acme/project-${index}`,
    }));
    renderModal({ items: many });
    fireEvent.change(screen.getByLabelText("Item limit"), { target: { value: "100" } });
    const parsed = JSON.parse(previewText()) as { items: unknown[] };
    expect(parsed.items).toHaveLength(100);
  });
});

/* -------------------------------------------------------------------------- */
/* The external builder                                                        */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — the external builder", () => {
  it("uses the builder of the caller and shows what it returns", () => {
    const onBuildFeed = vi.fn(() => "FROM THE CALLER");
    renderModal({ onBuildFeed });
    expect(previewText()).toBe("FROM THE CALLER");
  });

  it("hands the current form state to the builder", () => {
    const onBuildFeed = vi.fn((_request: SyndicationFeedBuildRequest) => "x");
    renderModal({ onBuildFeed });
    typeInto("Feed title", "A better title");
    typeInto("Feed description", "Hello");
    fireEvent.click(screen.getByRole("checkbox"));
    typeInto("Author name", "ada");
    fireEvent.change(screen.getByLabelText("Item limit"), { target: { value: "50" } });
    const request = onBuildFeed.mock.calls.at(-1)?.[0] as SyndicationFeedBuildRequest;
    expect(request.feedTitle).toBe("A better title");
    expect(request.feedDescription).toBe("Hello");
    expect(request.includeAuthor).toBe(true);
    expect(request.authorName).toBe("ada");
    expect(request.maxItems).toBe(50);
  });

  it("tells the builder which format the curator is looking at", () => {
    const onBuildFeed = vi.fn((_request: SyndicationFeedBuildRequest) => "x");
    renderModal({ onBuildFeed });
    fireEvent.click(tabs()[1]!);
    const request = onBuildFeed.mock.calls.at(-1)?.[0] as SyndicationFeedBuildRequest;
    expect(request.format).toBe("rss");
  });

  it("falls back to the safe builder when the builder of the caller fails", () => {
    const onBuildFeed = vi.fn(() => {
      throw new Error("broken");
    });
    renderModal({ onBuildFeed });
    expect(previewText()).toContain('"version": "https://jsonfeed.org/version/1.1"');
  });
});

/* -------------------------------------------------------------------------- */
/* Copy and download                                                           */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — copy and download", () => {
  it("copies the current format to the clipboard", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderModal();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy JSON Feed/ }));
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toContain("vercel/next.js");
    expect(await screen.findByText(/Copied JSON Feed/)).toBeTruthy();
  });

  it("copies the RSS when that format is selected", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderModal();
    fireEvent.click(tabs()[1]!);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy RSS/ }));
    });
    expect(writeText.mock.calls[0]?.[0]).toContain("<rss");
  });

  it("uses the copy handler of the caller", async () => {
    const onCopy = vi.fn();
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderModal({ onCopy });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy JSON Feed/ }));
    });
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onCopy.mock.calls[0]?.[0]).toContain("vercel/next.js");
    expect(onCopy.mock.calls[0]?.[1]).toBe("jsonfeed");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("reports a refused clipboard", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    });
    renderModal();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy JSON Feed/ }));
    });
    expect(await screen.findByText(/Copy failed/)).toBeTruthy();
  });

  it("downloads the JSON Feed as a .json file", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: /Download \.json/ }));
    expect(save).toHaveBeenCalledTimes(1);
    const options = save.mock.calls[0]?.[0];
    expect(options?.filename.endsWith(".json")).toBe(true);
    expect(options?.mimeType).toBe("application/feed+json;charset=utf-8");
    expect(options?.content).toContain("vercel/next.js");
  });

  it("downloads the RSS as a .rss.xml file", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderModal();
    fireEvent.click(tabs()[1]!);
    fireEvent.click(screen.getByRole("button", { name: /Download \.rss\.xml/ }));
    const options = save.mock.calls[0]?.[0];
    expect(options?.filename.endsWith(".rss.xml")).toBe(true);
    expect(options?.mimeType).toBe("application/rss+xml;charset=utf-8");
  });

  it("downloads the Atom feed as a .atom.xml file", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderModal();
    fireEvent.click(tabs()[2]!);
    fireEvent.click(screen.getByRole("button", { name: /Download \.atom\.xml/ }));
    const options = save.mock.calls[0]?.[0];
    expect(options?.filename.endsWith(".atom.xml")).toBe(true);
    expect(options?.mimeType).toBe("application/atom+xml;charset=utf-8");
  });

  it("uses the download handler of the caller", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    const onDownload = vi.fn();
    renderModal({ onDownload });
    fireEvent.click(screen.getByRole("button", { name: /Download \.json/ }));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onDownload.mock.calls[0]?.[1].endsWith(".json")).toBe(true);
    expect(onDownload.mock.calls[0]?.[2]).toBe("application/feed+json;charset=utf-8");
    expect(onDownload.mock.calls[0]?.[3]).toBe("jsonfeed");
    expect(save).not.toHaveBeenCalled();
  });

  it("disables copying and downloading without any item", () => {
    renderModal({ items: [] });
    expect(screen.getByRole("button", { name: /Copy/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /Download/ })).toHaveProperty("disabled", true);
    expect(screen.getByTestId("syndication-feed-empty")).toBeTruthy();
  });

  it("shows a friendly message when there is nothing to export", () => {
    renderModal({ items: [] });
    expect(screen.getByTestId("syndication-feed-empty").textContent).toContain(
      "There is nothing to export yet",
    );
  });

  it("names the file after the feed", () => {
    expect(syndicationFeedFilename("jsonfeed", "My open-source picks")).toBe(
      "syndication-my-open-source-picks.json",
    );
    expect(syndicationFeedFilename("rss", "")).toBe("syndication-feed.rss.xml");
    expect(syndicationFeedFilename("atom", "My picks")).toBe("syndication-my-picks.atom.xml");
    const token = ["gh", "p_", "a1B2".repeat(9)].join("");
    expect(syndicationFeedFilename("rss", `Picks ${token}`)).toBe("syndication-picks-redacted.rss.xml");
  });

  it("knows the extension and the MIME type of every format", () => {
    expect(SYNDICATION_STUDIO_FILE_EXTENSIONS).toEqual({
      jsonfeed: "json",
      rss: "rss.xml",
      atom: "atom.xml",
    });
    expect(SYNDICATION_STUDIO_MIME_TYPES).toEqual({
      jsonfeed: "application/feed+json;charset=utf-8",
      rss: "application/rss+xml;charset=utf-8",
      atom: "application/atom+xml;charset=utf-8",
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Safety                                                                      */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — safety", () => {
  it("never exports a private note", () => {
    const items = [
      {
        fullName: "acme/thing",
        description: "A public description",
        personalNote: "my-secret-reading-note",
      },
    ] as unknown as SyndicationStudioItem[];
    renderModal({ items });
    expect(previewText()).not.toContain("my-secret-reading-note");
    expect(previewText()).not.toContain("personalNote");
  });

  it("keeps a private note out of every format", () => {
    const items = [
      { fullName: "acme/thing", personalNote: "my-secret-reading-note" },
    ] as unknown as SyndicationStudioItem[];
    for (const format of SYNDICATION_STUDIO_FORMATS) {
      const output = buildDefaultSyndicationFeed(items, {
        format,
        feedTitle: "Feed",
        feedDescription: "",
        includeAuthor: false,
        authorName: "",
        maxItems: 25,
      });
      expect(output).not.toContain("my-secret-reading-note");
    }
  });

  it("masks a GitHub personal access token", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: `token ${FAKE_GHP} here` }],
    });
    expect(previewText()).not.toContain(FAKE_GHP);
    expect(previewText()).toContain(SYNDICATION_STUDIO_REDACTION);
  });

  it("masks a fine-grained personal access token", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: `token ${FAKE_GITHUB_PAT} here` }],
    });
    expect(previewText()).not.toContain(FAKE_GITHUB_PAT);
    expect(previewText()).toContain(SYNDICATION_STUDIO_REDACTION);
  });

  it("masks an OpenAI-style key", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: `token ${FAKE_SK} here` }],
    });
    expect(previewText()).not.toContain(FAKE_SK);
    expect(previewText()).toContain(SYNDICATION_STUDIO_REDACTION);
  });

  it("masks a Google API key", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: `token ${FAKE_AIZA} here` }],
    });
    expect(previewText()).not.toContain(FAKE_AIZA);
    expect(previewText()).toContain(SYNDICATION_STUDIO_REDACTION);
  });

  it("masks an AWS access key id", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: `token ${FAKE_AKIA} here` }],
    });
    expect(previewText()).not.toContain(FAKE_AKIA);
    expect(previewText()).toContain(SYNDICATION_STUDIO_REDACTION);
  });

  it("masks an authorization header", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: `token ${FAKE_BEARER} here` }],
    });
    expect(previewText()).not.toContain(FAKE_BEARER);
    expect(previewText()).toContain(SYNDICATION_STUDIO_REDACTION);
  });

  it("masks a credential in the feed title as well", () => {
    renderModal({ defaultTitle: `Feed ${FAKE_GHP}` });
    expect(previewText()).not.toContain(FAKE_GHP);
  });

  it("masks a credential that would otherwise leak", () => {
    expect(maskSyndicationSecrets(`x ${FAKE_GHP} y`)).toBe(
      `x ${SYNDICATION_STUDIO_REDACTION} y`,
    );
  });

  it("writes the language of the feed into every format", () => {
    const request = {
      format: "jsonfeed" as SyndicationFormat,
      feedTitle: "Feed",
      feedDescription: "",
      includeAuthor: false,
      authorName: "",
      maxItems: 25,
    };
    const json = JSON.parse(buildDefaultSyndicationFeed(ITEMS, request, "zh-TW")) as {
      language: string;
    };
    expect(json.language).toBe("zh-TW");
    const rss = buildDefaultSyndicationFeed(ITEMS, { ...request, format: "rss" }, "ja");
    expect(rss).toContain("<language>ja</language>");
    const atom = buildDefaultSyndicationFeed(ITEMS, { ...request, format: "atom" }, "ko");
    expect(atom).toContain('xml:lang="ko"');
  });

  it("drops an item without a usable name", () => {
    const prepared = prepareSyndicationItems(
      [{ fullName: "not-a-repo" }, { fullName: "acme/thing" }],
      25,
    );
    expect(prepared).toHaveLength(1);
    expect(prepared[0]?.fullName).toBe("acme/thing");
  });

  it("drops a duplicate item", () => {
    const prepared = prepareSyndicationItems(
      [{ fullName: "acme/thing" }, { fullName: "ACME/Thing" }],
      25,
    );
    expect(prepared).toHaveLength(1);
  });

  it("refuses a link that is not a public https URL", () => {
    const prepared = prepareSyndicationItems(
      [{ fullName: "acme/thing", url: "javascript:alert(1)" }],
      25,
    );
    expect(prepared[0]?.url).toBe("https://github.com/acme/thing");
  });

  it("renders a payload as text, never as markup", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: '<img src=x onerror="alert(1)">' }],
    });
    const code = screen.getByTestId("syndication-feed-code");
    expect(code.querySelector("img")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    // The payload stays literal text: no element is created from it.
    expect(code.textContent ?? "").toContain("<img src=x");
  });

  it("escapes a payload in the XML formats", () => {
    renderModal({
      items: [{ fullName: "acme/thing", description: '<img src=x onerror="alert(1)">' }],
    });
    fireEvent.click(tabs()[1]!);
    const text = previewText();
    expect(text).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(text).not.toContain("<img src=x");
  });

  it("never injects HTML and never frames another document", () => {
    const source = readComponentSource();
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toContain("<iframe");
    expect(source).not.toContain("srcDoc");
  });

  it("never hard-codes a light or dark colour", () => {
    const source = readComponentSource();
    const colors = [
      ...[...source.matchAll(/color:\s*"([^"]*)"/g)].map((match) => match[1] ?? ""),
      ...[...source.matchAll(/background:\s*"([^"]*)"/g)].map((match) => match[1] ?? ""),
      ...[...source.matchAll(/borderColor:\s*"([^"]*)"/g)].map((match) => match[1] ?? ""),
    ];
    expect(colors.length).toBeGreaterThan(0);
    for (const color of colors) {
      expect(color.startsWith("var(--")).toBe(true);
    }
  });

  it("never writes a hex colour into the source", () => {
    const source = readComponentSource();
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/\brgba?\(/);
    expect(source).not.toMatch(/\bhsla?\(/);
  });
});

/* -------------------------------------------------------------------------- */
/* Locales                                                                     */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — locales", () => {
  it("ships the same keys in every locale", () => {
    const reference = Object.keys(SYNDICATION_STUDIO_STRINGS.en).sort();
    for (const locale of SYNDICATION_STUDIO_LOCALES) {
      expect(Object.keys(SYNDICATION_STUDIO_STRINGS[locale]).sort(), locale).toEqual(reference);
    }
  });

  it("ships no blank string in any locale", () => {
    for (const locale of SYNDICATION_STUDIO_LOCALES) {
      for (const [key, value] of Object.entries(SYNDICATION_STUDIO_STRINGS[locale])) {
        expect(typeof value, `${locale}/${key}`).toBe("string");
        expect(value.trim().length, `${locale}/${key}`).toBeGreaterThan(0);
        expect(value, `${locale}/${key}`).not.toMatch(/[\n\r]/);
      }
    }
  });

  it("renders the traditional Chinese copy", () => {
    renderModal({ locale: "zh-TW" });
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("訂閱源工作室");
    expect(screen.getByText("訂閱源標題")).toBeTruthy();
    expect(screen.getByText("私人筆記絕不匯出")).toBeTruthy();
  });

  it("renders the simplified Chinese copy", () => {
    renderModal({ locale: "zh-CN" });
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("订阅源工作室");
    expect(screen.getByText("订阅源标题")).toBeTruthy();
  });

  it("renders the English copy", () => {
    renderModal({ locale: "en" });
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("Syndication feed studio");
    expect(screen.getByText("Feed title")).toBeTruthy();
  });

  it("renders the Japanese copy", () => {
    renderModal({ locale: "ja" });
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("購読フィード スタジオ");
    expect(screen.getByText("フィードのタイトル")).toBeTruthy();
  });

  it("renders the Korean copy", () => {
    renderModal({ locale: "ko" });
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("구독 피드 스튜디오");
    expect(screen.getByText("피드 제목")).toBeTruthy();
  });

  it("falls back to English for an unknown locale", () => {
    renderModal({ locale: "fr-FR" });
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("Syndication feed studio");
  });

  it("resolves every locale tag to one of the five catalogues", () => {
    for (const locale of SYNDICATION_STUDIO_LOCALES) {
      expect(SYNDICATION_STUDIO_LOCALES).toContain(resolveSyndicationLocale(locale));
    }
    expect(resolveSyndicationLocale("fr-FR")).toBe("en");
    expect(resolveSyndicationLocale(undefined)).toBe("en");
    expect(resolveSyndicationLocale("zh-TW")).toBe("zh-TW");
    expect(resolveSyndicationLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(resolveSyndicationLocale("zh_CN")).toBe("zh-CN");
    expect(resolveSyndicationLocale("ja-JP")).toBe("ja");
    expect(resolveSyndicationLocale("ko-KR")).toBe("ko");
  });
});

/* -------------------------------------------------------------------------- */
/* Accessibility                                                               */
/* -------------------------------------------------------------------------- */

describe("SyndicationFeedModal — accessibility", () => {
  it("keeps the visible text inside the accessible name of every button", () => {
    renderModal();
    for (const button of screen.getAllByRole("button")) {
      const visible = (button.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!visible) continue;
      const label = button.getAttribute("aria-label");
      if (label) {
        expect(label.replace(/\s+/g, " ")).toContain(visible);
      }
    }
  });

  it("names the icon-only close button", () => {
    renderModal();
    const close = screen.getByRole("button", { name: "Close the syndication feed studio" });
    expect((close.textContent ?? "").trim()).toBe("");
    expect(close.getAttribute("aria-label")).toBe("Close the syndication feed studio");
  });

  it("names the copy and download buttons after the format they act on", () => {
    renderModal();
    expect(screen.getByRole("button", { name: "Copy JSON Feed 1.1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download .json" })).toBeTruthy();
    fireEvent.click(tabs()[1]!);
    expect(screen.getByRole("button", { name: "Copy RSS 2.0" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download .rss.xml" })).toBeTruthy();
  });

  it("gives the dialog a focusable panel", () => {
    renderModal();
    expect(screen.getByRole("dialog").getAttribute("tabindex")).toBe("-1");
  });

  it("names every form control", () => {
    renderModal();
    expect(screen.getByLabelText("Feed title")).toBeTruthy();
    expect(screen.getByLabelText("Feed description")).toBeTruthy();
    expect(screen.getByLabelText("Item limit")).toBeTruthy();
    expect(screen.getByRole("checkbox")).toBeTruthy();
  });

  it("keeps the narrow layout free of horizontal overflow", () => {
    renderModal();
    const source = readComponentSource();
    expect(source).toContain("flex-wrap");
    expect(source).toContain("min-w-0");
    const preview = screen.getByTestId("syndication-feed-preview");
    expect(preview.className).toContain("overflow-auto");
    expect(preview.style.overflowX).toBe("auto");
  });

  it("keeps the format list wrappable on a narrow screen", () => {
    renderModal();
    expect(screen.getByRole("tablist").className).toContain("flex-wrap");
  });

  it("counts the bytes of the feed", () => {
    expect(syndicationByteLength("abc")).toBe(3);
    expect(syndicationByteLength("")).toBe(0);
  });

  it("keeps the status line polite", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderModal();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy JSON Feed/ }));
    });
    await waitFor(() => {
      expect(screen.getByTestId("syndication-feed-status").getAttribute("role")).toBe("status");
    });
  });
});

/* -------------------------------------------------------------------------- */
/* The builder on its own                                                      */
/* -------------------------------------------------------------------------- */

describe("buildDefaultSyndicationFeed", () => {
  const request = {
    format: "jsonfeed" as SyndicationFormat,
    feedTitle: "Feed",
    feedDescription: "",
    includeAuthor: false,
    authorName: "",
    maxItems: 25,
  };

  it("writes a JSON Feed 1.1 document", () => {
    const output = buildDefaultSyndicationFeed(ITEMS, request);
    const parsed = JSON.parse(output) as { version: string };
    expect(parsed.version).toBe("https://jsonfeed.org/version/1.1");
  });

  it("writes a RSS 2.0 document", () => {
    const output = buildDefaultSyndicationFeed(ITEMS, { ...request, format: "rss" });
    expect(output).toContain("<rss version=\"2.0\">");
    expect(output).toContain("</rss>");
  });

  it("writes an Atom 1.0 document", () => {
    const output = buildDefaultSyndicationFeed(ITEMS, { ...request, format: "atom" });
    expect(output).toContain("<feed xmlns=\"http://www.w3.org/2005/Atom\">");
    expect(output).toContain("</feed>");
  });

  it("never throws on a broken input", () => {
    const broken = [null, undefined, {}, { fullName: 42 }] as unknown as SyndicationStudioItem[];
    expect(() => buildDefaultSyndicationFeed(broken, request)).not.toThrow();
    expect(() =>
      buildDefaultSyndicationFeed(broken, { ...request, format: "atom" }),
    ).not.toThrow();
  });

  it("keeps the author out unless it is asked for", () => {
    const anonymous = buildDefaultSyndicationFeed(ITEMS, {
      ...request,
      includeAuthor: false,
      authorName: "zoe-author",
    });
    const signed = buildDefaultSyndicationFeed(ITEMS, {
      ...request,
      includeAuthor: true,
      authorName: "zoe-author",
    });
    expect(anonymous).not.toContain("zoe-author");
    expect(signed).toContain("zoe-author");
  });
});
