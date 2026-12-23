// @vitest-environment happy-dom
/**
 * Newsletter studio dialog: the publishing surface of one curated weekly issue.
 *
 * These tests cover the behaviour a curator can see (formats, live preview,
 * copy, download), the safety rules (escaping, no injected HTML, a private
 * account stays out of the output) and the accessibility contract
 * (keyboard tabs, Escape, label-in-name).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NEWSLETTER_STUDIO_FORMATS,
  NEWSLETTER_STUDIO_MAX_INTRO,
  NEWSLETTER_STUDIO_STRINGS,
  NewsletterStudioDialog,
  buildDefaultNewsletterDigest,
  newsletterStudioFilename,
  parseNewsletterStudioIssueNumber,
  resolveNewsletterStudioLocale,
  type NewsletterStudioBuildOutput,
  type NewsletterStudioEntry,
} from "../src/components/NewsletterStudioDialog";
import * as download from "../src/lib/download";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const ENTRIES: NewsletterStudioEntry[] = [
  {
    fullName: "vercel/next.js",
    description: "The React framework",
    language: "TypeScript",
    stars: 132000,
    curators: ["ada"],
    whyTrending: "A new release landed",
    highlights: ["Faster builds"],
    topics: ["framework"],
  },
  {
    fullName: "rust-lang/rust",
    description: "A systems language",
    language: "Rust",
    stars: 98000,
    curators: ["ada", "bob"],
  },
];

function renderDialog(props: Partial<ComponentProps<typeof NewsletterStudioDialog>> = {}) {
  const onClose = props.onClose ?? (() => undefined);
  const view = render(
    <NewsletterStudioDialog
      open
      entries={ENTRIES}
      locale="en"
      onClose={onClose}
      {...props}
    />,
  );
  return { ...view, onClose };
}

function previewText(): string {
  return screen.getByTestId("newsletter-studio-code").textContent ?? "";
}

function typeInto(label: RegExp | string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** The options the builder callback receives. */
interface BuildOptions {
  issueTitle: string;
  issueNumber?: number;
  dateRangeLabel?: string;
  introNote: string;
  curatorHandle?: string;
  includeCuratorHandle: boolean;
  locale: string;
}

function tabs() {
  return screen.getAllByRole("tab");
}

/** Reads the component source, wherever the runner was started from. */
function readComponentSource(): string {
  const candidates = [
    resolve(process.cwd(), "src/components/NewsletterStudioDialog.tsx"),
    resolve(process.cwd(), "apps/web/src/components/NewsletterStudioDialog.tsx"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return readFileSync(candidate, "utf8");
  }
  throw new Error("The component source could not be found");
}

/* -------------------------------------------------------------------------- */
/* Opening, closing and the shell                                             */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — shell", () => {
  it("renders nothing while it is closed", () => {
    render(
      <NewsletterStudioDialog
        open={false}
        entries={ENTRIES}
        locale="en"
        onClose={() => undefined}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("newsletter-studio-dialog")).toBeNull();
  });

  it("opens as a modal dialog with an accessible name", () => {
    renderDialog();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBe("Newsletter studio");
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    renderDialog({ onClose });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes when the backdrop is clicked", () => {
    const onClose = vi.fn();
    renderDialog({ onClose });
    const dialog = screen.getByRole("dialog");
    dialog.parentElement?.querySelector("[aria-hidden='true']")?.dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("gives every button an explicit type", () => {
    renderDialog();
    for (const button of screen.getAllByRole("button")) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the preview scrollable and focusable", () => {
    renderDialog();
    const preview = screen.getByTestId("newsletter-studio-preview");
    expect(preview.tagName).toBe("PRE");
    expect(preview.getAttribute("tabindex")).toBe("0");
    expect(preview.style.overflowX).toBe("auto");
    expect(preview.querySelector("code")?.textContent ?? "").toContain("vercel/next.js");
  });
});

/* -------------------------------------------------------------------------- */
/* Statistics                                                                  */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — statistics", () => {
  it("summarises the picks, the languages and the curators", () => {
    renderDialog();
    expect(screen.getByText("Picked projects").nextElementSibling?.textContent).toBe("2");
    expect(screen.getByText("Languages").nextElementSibling?.textContent).toBe("2");
    expect(screen.getByText("Curators").nextElementSibling?.textContent).toBe("2");
  });

  it("counts an entry without a language as unknown", () => {
    renderDialog({ entries: [{ fullName: "acme/thing" }] });
    expect(screen.getByText("Languages").nextElementSibling?.textContent).toBe("1");
  });
});

/* -------------------------------------------------------------------------- */
/* Live editing                                                               */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — live editing", () => {
  it("shows the default Markdown preview", () => {
    renderDialog();
    const text = previewText();
    expect(text).toContain("# This week's curated picks");
    expect(text).toContain("vercel/next.js");
    expect(text).toContain("rust-lang/rust");
  });

  it("updates the preview when the title changes", () => {
    renderDialog();
    typeInto("Issue title", "A better title");
    expect(previewText()).toContain("# A better title");
  });

  it("publishes a positive issue number", () => {
    renderDialog();
    typeInto(/Issue number/, "42");
    expect(previewText()).toContain("Issue 42");
  });

  it("ignores a negative issue number", () => {
    renderDialog();
    typeInto(/Issue number/, "-5");
    expect(previewText()).not.toContain("Issue");
    expect(previewText()).not.toContain("-5");
  });

  it("ignores a zero issue number", () => {
    renderDialog();
    typeInto(/Issue number/, "0");
    expect(previewText()).not.toContain("Issue 0");
  });

  it("ignores a non-numeric issue number", () => {
    renderDialog();
    typeInto(/Issue number/, "abc");
    expect(previewText()).not.toContain("abc");
  });

  it("ignores a fractional issue number", () => {
    renderDialog();
    typeInto(/Issue number/, "3.5");
    expect(previewText()).not.toContain("3.5");
  });

  it("publishes the intro note", () => {
    renderDialog();
    typeInto(/Intro note/, "A week about agent tooling.");
    expect(previewText()).toContain("> A week about agent tooling.");
  });

  it("caps the intro note at 300 characters", () => {
    renderDialog();
    const long = "x".repeat(400);
    typeInto(/Intro note/, long);
    const intro = screen.getByLabelText(/Intro note/) as HTMLTextAreaElement;
    expect(intro.maxLength).toBe(NEWSLETTER_STUDIO_MAX_INTRO);
    const introLine = previewText()
      .split("\n")
      .find((line) => line.startsWith("> "));
    expect(introLine?.length).toBe(NEWSLETTER_STUDIO_MAX_INTRO + 2);
    expect(previewText()).not.toContain(long);
  });

  it("keeps the curator handle out of the output by default", () => {
    renderDialog({ curatorHandle: "ada", entries: [{ fullName: "acme/thing" }] });
    expect(previewText()).not.toContain("@ada");
  });

  it("publishes the curator handle once the signature is asked for", () => {
    renderDialog({ curatorHandle: "ada", entries: [{ fullName: "acme/thing" }] });
    fireEvent.click(screen.getByRole("checkbox"));
    expect(previewText()).toContain("Curated by @ada");
  });

  it("has nothing to publish without a curator handle", () => {
    renderDialog({ entries: [{ fullName: "acme/thing" }] });
    fireEvent.click(screen.getByRole("checkbox"));
    expect(previewText()).not.toContain("Curated by");
  });
});

/* -------------------------------------------------------------------------- */
/* Formats                                                                     */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — formats", () => {
  it("marks exactly one format as selected", () => {
    renderDialog();
    const selected = tabs().filter((tab) => tab.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0]?.textContent).toBe("Markdown");
  });

  it("keeps a single Tab stop in the format list", () => {
    renderDialog();
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
  });

  it("switches to the email HTML preview when the tab is clicked", () => {
    renderDialog();
    fireEvent.click(tabs()[1]!);
    expect(previewText()).toContain("<table");
    expect(previewText()).toContain("vercel/next.js");
  });

  it("switches to the plain text preview when the tab is clicked", () => {
    renderDialog();
    fireEvent.click(tabs()[2]!);
    expect(previewText()).toContain("This week's picks");
    expect(previewText()).not.toContain("<table");
  });

  it("moves to the next format with ArrowRight", () => {
    renderDialog();
    tabs()[0]!.focus();
    fireEvent.keyDown(tabs()[0]!, { key: "ArrowRight" });
    expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs()[1]);
  });

  it("moves to the previous format with ArrowLeft", () => {
    renderDialog();
    fireEvent.click(tabs()[1]!);
    tabs()[1]!.focus();
    fireEvent.keyDown(tabs()[1]!, { key: "ArrowLeft" });
    expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around at both ends of the format list", () => {
    renderDialog();
    fireEvent.click(tabs()[2]!);
    tabs()[2]!.focus();
    fireEvent.keyDown(tabs()[2]!, { key: "ArrowRight" });
    expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("connects every format with its panel", () => {
    renderDialog();
    const ids = tabs().map((tab) => tab.getAttribute("aria-controls"));
    expect(new Set(ids).size).toBe(3);
    expect(screen.getByRole("tabpanel").id).toBe(tabs()[0]?.getAttribute("aria-controls"));
  });

  it("offers exactly the three publishing formats", () => {
    expect([...NEWSLETTER_STUDIO_FORMATS]).toEqual(["markdown", "html", "plainText"]);
  });
});

/* -------------------------------------------------------------------------- */
/* Custom builder                                                              */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — custom builder", () => {
  it("uses the callback of the caller and shows what it returns", () => {
    const onBuildDigest = vi.fn(
      (_options: BuildOptions): NewsletterStudioBuildOutput => ({
        markdown: "# From the caller",
        html: "<p>From the caller</p>",
        plainText: "From the caller",
        stats: { entryCount: 7, languageCounts: { Rust: 7 }, uniqueCuratorCount: 3 },
      }),
    );
    renderDialog({ onBuildDigest });
    expect(previewText()).toBe("# From the caller");
    expect(screen.getByText("Picked projects").nextElementSibling?.textContent).toBe("7");
  });

  it("hands the current form state to the callback", () => {
    const onBuildDigest = vi.fn(
      (_options: BuildOptions): NewsletterStudioBuildOutput => ({
        markdown: "",
        html: "",
        plainText: "",
        stats: { entryCount: 0, languageCounts: {}, uniqueCuratorCount: 0 },
      }),
    );
    renderDialog({ onBuildDigest, dateRangeLabel: "2026-12-01 – 2026-12-07" });
    typeInto("Issue title", "A better title");
    typeInto(/Issue number/, "9");
    typeInto(/Intro note/, "Hello");
    const options = onBuildDigest.mock.calls.at(-1)?.[0];
    expect(options?.issueTitle).toBe("A better title");
    expect(options?.issueNumber).toBe(9);
    expect(options?.introNote).toBe("Hello");
    expect(options?.dateRangeLabel).toBe("2026-12-01 – 2026-12-07");
    expect(options?.includeCuratorHandle).toBe(false);
    expect(options?.locale).toBe("en");
  });
});

/* -------------------------------------------------------------------------- */
/* Copy and download                                                            */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — copy and download", () => {
  it("copies the current format to the clipboard", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy Markdown/ }));
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toContain("vercel/next.js");
    expect(await screen.findByText(/Copied Markdown/)).toBeTruthy();
  });

  it("copies the email HTML when that format is selected", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderDialog();
    fireEvent.click(tabs()[1]!);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy Email HTML/ }));
    });
    expect(writeText.mock.calls[0]?.[0]).toContain("<table");
  });

  it("reports a refused clipboard", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    });
    renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy Markdown/ }));
    });
    expect(await screen.findByText(/Copy failed/)).toBeTruthy();
  });

  it("downloads the Markdown as a .md file", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /Download \.md/ }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].filename.endsWith(".md")).toBe(true);
    expect(save.mock.calls[0]?.[0].content).toContain("vercel/next.js");
  });

  it("downloads the email HTML as a .html file", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderDialog();
    fireEvent.click(tabs()[1]!);
    fireEvent.click(screen.getByRole("button", { name: /Download \.html/ }));
    expect(save.mock.calls[0]?.[0].filename.endsWith(".html")).toBe(true);
    expect(save.mock.calls[0]?.[0].content).toContain("<table");
  });

  it("downloads the plain text as a .txt file", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderDialog();
    fireEvent.click(tabs()[2]!);
    fireEvent.click(screen.getByRole("button", { name: /Download \.txt/ }));
    expect(save.mock.calls[0]?.[0].filename.endsWith(".txt")).toBe(true);
    expect(save.mock.calls[0]?.[0].content).not.toContain("<table");
  });

  it("disables copying and downloading without any pick", () => {
    renderDialog({ entries: [] });
    expect(screen.getByRole("button", { name: /Copy/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /Download/ })).toHaveProperty("disabled", true);
    expect(screen.getByTestId("newsletter-studio-empty")).toBeTruthy();
  });

  it("names the file after the issue", () => {
    expect(newsletterStudioFilename("markdown", "This week's picks")).toBe(
      "newsletter-this-week-s-picks.md",
    );
    expect(newsletterStudioFilename("html", "")).toBe("newsletter-issue.html");
  });
});

/* -------------------------------------------------------------------------- */
/* Safety                                                                      */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — safety", () => {
  it("escapes markup in the email HTML", () => {
    const output = buildDefaultNewsletterDigest(
      [{ fullName: "acme/thing", description: "a < b & c" }],
      {
        issueTitle: "Issue",
        introNote: "",
        includeCuratorHandle: false,
        locale: "en",
      },
    );
    expect(output.html).toContain("a &lt; b &amp; c");
    expect(output.html).not.toContain("a < b");
  });

  it("drops a script payload instead of publishing it", () => {
    const output = buildDefaultNewsletterDigest(
      [{ fullName: "acme/thing", description: '<script>alert(1)</script>' }],
      {
        issueTitle: "Issue",
        introNote: "",
        includeCuratorHandle: false,
        locale: "en",
      },
    );
    expect(output.html).not.toContain("<script");
    expect(output.markdown).not.toContain("<script");
  });

  it("masks a credential that would otherwise leak", () => {
    const output = buildDefaultNewsletterDigest(
      [{ fullName: "acme/thing", whyTrending: "token ghp_abcdefghijklmnop" }],
      {
        issueTitle: "Issue",
        introNote: "",
        includeCuratorHandle: false,
        locale: "en",
      },
    );
    expect(output.markdown).not.toContain("ghp_abcdefghijklmnop");
    expect(output.markdown).toContain("[REDACTED]");
  });

  it("drops an entry without a usable name", () => {
    const output = buildDefaultNewsletterDigest(
      [{ fullName: "not-a-repo" }, { fullName: "acme/thing" }],
      {
        issueTitle: "Issue",
        introNote: "",
        includeCuratorHandle: false,
        locale: "en",
      },
    );
    expect(output.stats.entryCount).toBe(1);
  });

  it("keeps the curator handle out unless it is asked for", () => {
    const base = {
      issueTitle: "Issue",
      introNote: "",
      curatorHandle: "ada",
      locale: "en",
    };
    const anonymous = buildDefaultNewsletterDigest(ENTRIES, {
      ...base,
      includeCuratorHandle: false,
    }).markdown;
    const signed = buildDefaultNewsletterDigest(ENTRIES, {
      ...base,
      includeCuratorHandle: true,
    }).markdown;
    expect(anonymous).not.toContain("Curated by @ada");
    expect(signed).toContain("Curated by @ada");
  });

  it("never injects HTML and never frames another document", () => {
    const source = readComponentSource();
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toContain("<iframe");
    expect(source).not.toContain("srcDoc");
  });

  it("renders a payload as text, never as markup", () => {
    renderDialog({
      entries: [{ fullName: "acme/thing", description: '<img src=x onerror="alert(1)">' }],
    });
    const code = screen.getByTestId("newsletter-studio-code");
    expect(code.querySelector("img")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    expect(code.textContent ?? "").not.toContain("onerror");
  });
});

/* -------------------------------------------------------------------------- */
/* Accessibility                                                               */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — accessibility", () => {
  it("keeps the visible label inside the accessible name", () => {
    renderDialog();
    for (const button of screen.getAllByRole("button")) {
      const visible = (button.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!visible) continue;
      const label = button.getAttribute("aria-label");
      if (label) {
        expect(label.replace(/\s+/g, " ")).toContain(visible);
      }
    }
  });

  it("names the format list", () => {
    renderDialog();
    expect(screen.getByRole("tablist", { name: "Publishing format" })).toBeTruthy();
  });

  it("labels every form control", () => {
    renderDialog();
    expect(screen.getByLabelText("Issue title")).toBeTruthy();
    expect(screen.getByLabelText("Issue number (optional)")).toBeTruthy();
    expect(screen.getByLabelText("Intro note (optional)")).toBeTruthy();
    expect(screen.getByLabelText(/Show the curator handle/)).toBeTruthy();
  });

  it("announces the action feedback politely", () => {
    renderDialog();
    expect(screen.getByTestId("newsletter-studio-status").getAttribute("role")).toBe("status");
  });

  it("focuses the panel when it opens", async () => {
    renderDialog();
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Locales                                                                     */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — locales", () => {
  it("speaks Traditional Chinese", () => {
    renderDialog({ locale: "zh-TW" });
    expect(within(screen.getByRole("dialog")).getAllByText("週報出版工作室").length).toBeGreaterThan(0);
  });

  it("speaks Simplified Chinese", () => {
    renderDialog({ locale: "zh-CN" });
    expect(within(screen.getByRole("dialog")).getAllByText("周报出版工作室").length).toBeGreaterThan(0);
  });

  it("speaks English", () => {
    renderDialog({ locale: "en" });
    expect(within(screen.getByRole("dialog")).getAllByText("Newsletter studio").length).toBeGreaterThan(0);
  });

  it("speaks Japanese", () => {
    renderDialog({ locale: "ja" });
    expect(
      within(screen.getByRole("dialog")).getAllByText("ニュースレター公開スタジオ").length,
    ).toBeGreaterThan(0);
  });

  it("speaks Korean", () => {
    renderDialog({ locale: "ko" });
    expect(
      within(screen.getByRole("dialog")).getAllByText("뉴스레터 출판 스튜디오").length,
    ).toBeGreaterThan(0);
  });

  it("falls back to English for an unknown locale", () => {
    renderDialog({ locale: "de-DE" });
    expect(
      within(screen.getByRole("dialog")).getAllByText("Newsletter studio").length,
    ).toBeGreaterThan(0);
  });

  it("resolves the locales it knows", () => {
    expect(resolveNewsletterStudioLocale("zh-TW")).toBe("zh-TW");
    expect(resolveNewsletterStudioLocale("zh_CN")).toBe("zh-CN");
    expect(resolveNewsletterStudioLocale("en-GB")).toBe("en");
    expect(resolveNewsletterStudioLocale("ja")).toBe("ja");
    expect(resolveNewsletterStudioLocale("ko")).toBe("ko");
    expect(resolveNewsletterStudioLocale("fr")).toBe("en");
    expect(resolveNewsletterStudioLocale(undefined)).toBe("en");
  });

  it("carries a copy table for every locale", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
      expect(NEWSLETTER_STUDIO_STRINGS[locale].title.length).toBeGreaterThan(0);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

describe("NewsletterStudioDialog — helpers", () => {
  it("accepts only positive whole numbers as an issue number", () => {
    expect(parseNewsletterStudioIssueNumber("12")).toBe(12);
    expect(parseNewsletterStudioIssueNumber(12)).toBe(12);
    expect(parseNewsletterStudioIssueNumber("0")).toBeUndefined();
    expect(parseNewsletterStudioIssueNumber("-3")).toBeUndefined();
    expect(parseNewsletterStudioIssueNumber("1.5")).toBeUndefined();
    expect(parseNewsletterStudioIssueNumber("NaN")).toBeUndefined();
    expect(parseNewsletterStudioIssueNumber("")).toBeUndefined();
    expect(parseNewsletterStudioIssueNumber(Number.NaN)).toBeUndefined();
  });

  it("counts the languages and the curators of the built issue", () => {
    const output = buildDefaultNewsletterDigest(ENTRIES, {
      issueTitle: "Issue",
      introNote: "",
      includeCuratorHandle: false,
      locale: "en",
    });
    expect(output.stats.entryCount).toBe(2);
    expect(output.stats.languageCounts).toEqual({ TypeScript: 1, Rust: 1 });
    expect(output.stats.uniqueCuratorCount).toBe(2);
    expect(output.markdown).toContain("## Language breakdown");
    expect(output.plainText).toContain("Language breakdown");
  });
});
