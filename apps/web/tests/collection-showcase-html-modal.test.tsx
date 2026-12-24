// @vitest-environment happy-dom
/**
 * Collection showcase HTML studio: preview and export a zero-script static page.
 *
 * Covers what a curator can see and do (live rebuild, grouping, anonymity,
 * preview, source, copy, download), the safety contract (empty sandbox, no
 * script, escaped text, masked credentials, github links only) and the
 * accessibility contract (dialog, tabs, label in name, five locales).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState, type ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SHOWCASE_MODAL_LOCALES,
  SHOWCASE_MODAL_STRINGS,
  CollectionShowcaseHtmlModal,
  buildFallbackShowcaseHtml,
  escapeShowcaseModalHtml,
  redactShowcaseModalSecrets,
  resolveShowcaseModalLocale,
  toShowcaseModalFilename,
  type ShowcaseHtmlBuildOutput,
  type ShowcaseHtmlBuildRequest,
  type ShowcaseModalRepoItem,
} from "../src/components/CollectionShowcaseHtmlModal";
import * as download from "../src/lib/download";

type Props = ComponentProps<typeof CollectionShowcaseHtmlModal>;

const en = SHOWCASE_MODAL_STRINGS.en;

/**
 * A credential shaped string, assembled at run time so that the repository
 * never carries a literal that a secret scanner would flag.
 */
const FAKE_KEY = ["ghp_", "A1b2C3d4E5f6G7h8", "I9j0K1l2M3n4O5p6"].join("");

const REPOS: ShowcaseModalRepoItem[] = [
  {
    fullName: "rust-lang/rust",
    description: "A systems language",
    whySelected: "Fast and memory safe",
    language: "Rust",
    stars: 90000,
    licenseSpdx: "MIT",
    topics: ["compiler", "systems"],
  },
  {
    fullName: "facebook/react",
    description: "A user interface library",
    language: "TypeScript",
    stars: 220000,
    licenseSpdx: "MIT",
  },
  {
    fullName: "vercel/next.js",
    language: "JavaScript",
    archived: true,
  },
];

const REQUEST: ShowcaseHtmlBuildRequest = {
  title: "My collection",
  subtitle: "A short subtitle",
  groupBy: "language",
  includeCuratorHandle: false,
  curatorHandle: "",
};

const COMPONENT_PATH = ["src", "apps/web/src"]
  .map((root) => resolve(process.cwd(), root, "components/CollectionShowcaseHtmlModal.tsx"))
  .find((candidate) => existsSync(candidate));
const COMPONENT_SOURCE = readFileSync(COMPONENT_PATH!, "utf8");

function makeOutput(patch: Partial<ShowcaseHtmlBuildOutput> = {}): ShowcaseHtmlBuildOutput {
  return {
    html: '<!DOCTYPE html><html lang="en"><head></head><body><p>page</p></body></html>',
    repoCount: 3,
    groupCount: 2,
    truncated: false,
    byteLength: 128,
    suggestedFilename: "collection.html",
    ...patch,
  };
}

function renderModal(props: Partial<Props> = {}) {
  const onClose = vi.fn();
  const view = render(
    <CollectionShowcaseHtmlModal open locale="en" repos={REPOS} onClose={onClose} {...props} />,
  );
  return { ...view, onClose };
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  const spy = vi.fn(writeText);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
  return spy;
}

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const frame = () => screen.getByTestId("showcase-html-frame") as HTMLIFrameElement;
const source = () => screen.getByTestId("showcase-html-code").textContent ?? "";
const statusText = () => screen.getByTestId("showcase-html-status").textContent;
const tab = (id: string) => screen.getByTestId(`showcase-tab-${id}`);
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("shell", () => {
  it("renders nothing while closed", () => {
    renderModal({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not build anything while closed", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ open: false, onBuildHtml });
    expect(onBuildHtml).not.toHaveBeenCalled();
  });

  it("opens as a modal dialog named after the studio", () => {
    renderModal();
    const dialog = screen.getByRole("dialog", { name: en.title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("closes on Escape", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the close button", () => {
    const { onClose } = renderModal();
    fireEvent.click(button(en.close));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the backdrop", () => {
    const { onClose } = renderModal();
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves focus into the dialog and gives it back on close", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Export
          </button>
          <CollectionShowcaseHtmlModal
            open={open}
            locale="en"
            repos={REPOS}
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
});

describe("settings", () => {
  it("sends the typed title to the engine", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml });
    const input = screen.getByLabelText(en.titleLabel) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Fresh title" } });
    expect(onBuildHtml.mock.lastCall?.[0].title).toBe("Fresh title");
  });

  it("sends the typed subtitle to the engine", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml });
    const input = screen.getByLabelText(en.subtitleLabel) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Fresh subtitle" } });
    expect(onBuildHtml.mock.lastCall?.[0].subtitle).toBe("Fresh subtitle");
  });

  it("keeps the language grouping first", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml });
    expect(onBuildHtml.mock.lastCall?.[0].groupBy).toBe("language");
  });

  it("switches the request to a flat list", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml });
    fireEvent.click(screen.getByTestId("showcase-group-flat"));
    expect(onBuildHtml.mock.lastCall?.[0].groupBy).toBe("flat");
  });

  it("marks the active grouping with aria-pressed", () => {
    renderModal();
    const language = screen.getByTestId("showcase-group-language");
    const flat = screen.getByTestId("showcase-group-flat");
    expect(language.getAttribute("aria-pressed")).toBe("true");
    expect(flat.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(flat);
    expect(flat.getAttribute("aria-pressed")).toBe("true");
    expect(language.getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the curator handle hidden while the switch is off", () => {
    renderModal();
    expect(screen.queryByLabelText(en.curatorHandleLabel)).toBeNull();
  });

  it("shows the curator handle once the switch is on", () => {
    renderModal();
    fireEvent.click(screen.getByLabelText(en.includeCurator));
    expect(screen.getByLabelText(en.curatorHandleLabel)).toBeTruthy();
  });

  it("keeps the curator anonymous by default", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml });
    expect(onBuildHtml.mock.lastCall?.[0].includeCuratorHandle).toBe(false);
    expect(onBuildHtml.mock.lastCall?.[0].curatorHandle).toBe("");
  });

  it("sends the curator handle only when it is published", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml, defaultCuratorHandle: "octocat" });
    fireEvent.click(screen.getByLabelText(en.includeCurator));
    expect(onBuildHtml.mock.lastCall?.[0].includeCuratorHandle).toBe(true);
    expect(onBuildHtml.mock.lastCall?.[0].curatorHandle).toBe("octocat");
  });

  it("hides the handle again when the switch goes off", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml, defaultCuratorHandle: "octocat" });
    fireEvent.click(screen.getByLabelText(en.includeCurator));
    fireEvent.click(screen.getByLabelText(en.includeCurator));
    expect(screen.queryByLabelText(en.curatorHandleLabel)).toBeNull();
    expect(onBuildHtml.mock.lastCall?.[0].includeCuratorHandle).toBe(false);
    expect(onBuildHtml.mock.lastCall?.[0].curatorHandle).toBe("");
  });

  it("states the safety guarantees", () => {
    renderModal();
    expect(screen.getByTestId("showcase-html-security").textContent).toContain(en.securityBadge);
  });
});

describe("preview and source tabs", () => {
  it("starts on the preview tab", () => {
    renderModal();
    expect(tab("preview").getAttribute("aria-selected")).toBe("true");
    expect(tab("source").getAttribute("aria-selected")).toBe("false");
  });

  it("switches to the source tab on click", () => {
    renderModal();
    fireEvent.click(tab("source"));
    expect(tab("source").getAttribute("aria-selected")).toBe("true");
    expect(tab("preview").getAttribute("aria-selected")).toBe("false");
  });

  it("moves to the next tab with ArrowRight", () => {
    renderModal();
    fireEvent.keyDown(tab("preview"), { key: "ArrowRight" });
    expect(tab("source").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps to the first tab with ArrowLeft", () => {
    renderModal();
    fireEvent.keyDown(tab("source"), { key: "ArrowLeft" });
    expect(tab("preview").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first tab with Home", () => {
    renderModal();
    fireEvent.click(tab("source"));
    fireEvent.keyDown(tab("source"), { key: "Home" });
    expect(tab("preview").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the last tab with End", () => {
    renderModal();
    fireEvent.keyDown(tab("preview"), { key: "End" });
    expect(tab("source").getAttribute("aria-selected")).toBe("true");
  });

  it("gives the tab list an accessible name", () => {
    renderModal();
    expect(screen.getByRole("tablist", { name: en.tabsLabel })).toBeTruthy();
  });

  it("wires every tab to its panel", () => {
    renderModal();
    for (const id of ["preview", "source"]) {
      const controls = tab(id).getAttribute("aria-controls");
      expect(controls).toBeTruthy();
      expect(document.querySelector(`[role="tabpanel"][id="${controls}"]`)).not.toBeNull();
    }
  });
});

describe("the sandbox", () => {
  it("renders the preview inside an empty sandbox", () => {
    renderModal();
    expect(frame().getAttribute("sandbox")).toBe("");
  });

  it("never allows scripts or same origin access", () => {
    renderModal();
    const element = frame();
    expect(element.hasAttribute("allow-scripts")).toBe(false);
    expect(element.hasAttribute("allow-same-origin")).toBe(false);
    expect(element.getAttribute("allow")).toBeNull();
  });

  it("keeps the empty sandbox even when the caller injects a script", () => {
    renderModal({
      onBuildHtml: () =>
        makeOutput({ html: '<!DOCTYPE html><html><body><script>alert(1)</script></body></html>' }),
    });
    expect(frame().getAttribute("sandbox")).toBe("");
  });

  it("shows the built page inside the frame", () => {
    renderModal();
    const element = frame();
    const payload = element.getAttribute("srcdoc") ?? element.srcdoc ?? "";
    expect(payload).toContain("<!DOCTYPE html>");
  });

  it("names the frame for the screen reader", () => {
    renderModal();
    expect(frame().getAttribute("title")).toBe(en.previewTitle);
  });

  it("shows the page as text on the source tab", () => {
    renderModal();
    fireEvent.click(tab("source"));
    expect(source()).toContain("<!DOCTYPE html>");
  });

  it("never injects markup from a string", () => {
    expect(COMPONENT_SOURCE).not.toContain("dangerouslySetInnerHTML");
    expect(COMPONENT_SOURCE).not.toContain("innerHTML");
  });
});

describe("statistics", () => {
  it("counts the repositories of the page", () => {
    renderModal();
    fireEvent.click(tab("source"));
    expect(screen.getByTestId("showcase-html-stats").textContent).toContain("3");
  });

  it("counts the groups of the page", () => {
    renderModal();
    fireEvent.click(tab("source"));
    expect(screen.getByTestId("showcase-html-stats").textContent).toContain(en.statGroups);
  });

  it("reports the byte size of the page", () => {
    renderModal();
    fireEvent.click(tab("source"));
    expect(Number(screen.getByTestId("showcase-html-bytes").textContent)).toBeGreaterThan(0);
  });

  it("warns when the page was truncated", () => {
    renderModal({ onBuildHtml: () => makeOutput({ truncated: true }) });
    fireEvent.click(tab("source"));
    expect(screen.getByTestId("showcase-html-truncated").textContent).toBe(en.truncated);
  });
});

describe("a caller supplied engine", () => {
  it("replaces the built in fallback", () => {
    renderModal({ onBuildHtml: () => makeOutput({ html: "<html><body>custom page</body></html>" }) });
    expect(source()).toContain("custom page");
  });

  it("receives the whole request", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml });
    const request = onBuildHtml.mock.lastCall?.[0] as ShowcaseHtmlBuildRequest;
    expect(request.title).toBe(en.defaultTitle);
    expect(request.groupBy).toBe("language");
    expect(request.includeCuratorHandle).toBe(false);
  });

  it("receives the curator handle when it is published", () => {
    const onBuildHtml = vi.fn<(request: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput>(() => makeOutput());
    renderModal({ onBuildHtml, defaultCuratorHandle: "octocat" });
    fireEvent.click(screen.getByLabelText(en.includeCurator));
    expect((onBuildHtml.mock.lastCall?.[0] as ShowcaseHtmlBuildRequest).curatorHandle).toBe(
      "octocat",
    );
  });

  it("keeps the dialog open when the engine throws", () => {
    renderModal({
      onBuildHtml: () => {
        throw new Error("boom");
      },
    });
    expect(screen.getByRole("alert").textContent).toBe(en.buildFailed);
    expect(button(en.copyHtml).disabled).toBe(true);
    expect(button(en.downloadHtml).disabled).toBe(true);
  });
});

describe("copy and download", () => {
  it("hands the page to the caller", async () => {
    const onCopyHtml = vi.fn();
    renderModal({ onCopyHtml });
    await click(button(en.copyHtml));
    expect(onCopyHtml).toHaveBeenCalledTimes(1);
    expect(onCopyHtml.mock.calls[0][0]).toContain("<!DOCTYPE html>");
    expect(statusText()).toBe(en.copied);
  });

  it("writes to the clipboard without a caller", async () => {
    const spy = stubClipboard(async () => undefined);
    renderModal();
    await click(button(en.copyHtml));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toContain("<!DOCTYPE html>");
    expect(statusText()).toBe(en.copied);
  });

  it("reports a refused clipboard", async () => {
    stubClipboard(async () => {
      throw new Error("no permission");
    });
    renderModal();
    await click(button(en.copyHtml));
    expect(statusText()).toBe(en.copyFailed);
  });

  it("hands the page and the file name to the caller", async () => {
    const onDownloadHtml = vi.fn();
    renderModal({ onDownloadHtml });
    await click(button(en.downloadHtml));
    expect(onDownloadHtml).toHaveBeenCalledTimes(1);
    const [html, filename] = onDownloadHtml.mock.calls[0] as [string, string];
    expect(html).toContain("<!DOCTYPE html>");
    expect(filename.endsWith(".html")).toBe(true);
  });

  it("downloads one html file without a caller", async () => {
    const fallback = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderModal({ defaultTitle: "My collection" });
    await click(button(en.downloadHtml));
    expect(fallback).toHaveBeenCalledTimes(1);
    const options = fallback.mock.calls[0][0];
    expect(options.filename).toBe("my-collection.html");
    expect(options.content).toContain("<!DOCTYPE html>");
    expect(options.mimeType).toContain("text/html");
  });

  it("uses the file name the engine suggests", async () => {
    const onDownloadHtml = vi.fn();
    renderModal({ onBuildHtml: () => makeOutput({ suggestedFilename: "curated.html" }), onDownloadHtml });
    await click(button(en.downloadHtml));
    expect(onDownloadHtml.mock.calls[0][1]).toBe("curated.html");
  });

  it("reports a failed download", async () => {
    renderModal({
      onDownloadHtml: () => {
        throw new Error("disk full");
      },
    });
    await click(button(en.downloadHtml));
    expect(statusText()).toBe(en.downloadFailed);
  });
});

describe("an empty collection", () => {
  it("explains that there is nothing to export", () => {
    renderModal({ repos: [] });
    expect(screen.getByTestId("showcase-html-empty").textContent).toContain(en.empty);
  });

  it("disables both actions", () => {
    renderModal({ repos: [] });
    expect(button(en.copyHtml).disabled).toBe(true);
    expect(button(en.downloadHtml).disabled).toBe(true);
  });
});

describe("the fallback page", () => {
  it("carries a strict content security policy", () => {
    const html = buildFallbackShowcaseHtml(REPOS, REQUEST, "en").html;
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("base-uri 'none'");
  });

  it("holds no script", () => {
    const html = buildFallbackShowcaseHtml(REPOS, REQUEST, "en").html;
    expect(html.toLowerCase()).not.toContain("<script");
  });

  it("escapes markup in the title", () => {
    const html = buildFallbackShowcaseHtml(
      REPOS,
      { ...REQUEST, title: '<img src=x onerror="alert(1)">' },
      "en",
    ).html;
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('onerror="alert(1)"');
  });

  it("escapes quotes in the description", () => {
    const html = buildFallbackShowcaseHtml(
      [{ fullName: "a/b", description: 'He said "hello"' }],
      REQUEST,
      "en",
    ).html;
    expect(html).toContain("&quot;hello&quot;");
  });

  it("masks a credential shaped string", () => {
    const html = buildFallbackShowcaseHtml(
      [{ fullName: "a/b", description: "token " + FAKE_KEY + " end" }],
      REQUEST,
      "en",
    ).html;
    expect(html).not.toContain(FAKE_KEY);
    expect(html).toContain("[REDACTED]");
  });

  it("masks a credential outside of a repository field", () => {
    expect(redactShowcaseModalSecrets("Bearer " + FAKE_KEY)).toBe("[REDACTED]");
  });

  it("links to github only", () => {
    const html = buildFallbackShowcaseHtml(
      [{ fullName: "a/b", description: "see https://evil.example/x" }],
      REQUEST,
      "en",
    ).html;
    const hrefs = html.match(/href="[^"]*"/g) ?? [];
    expect(hrefs.length).toBeGreaterThan(0);
    const external = hrefs.filter((href) => !href.startsWith('href="#'));
    expect(external.length).toBeGreaterThan(0);
    for (const href of external) expect(href.startsWith('href="https://github.com/')).toBe(true);
  });

  it("neutralises a script scheme", () => {
    const html = buildFallbackShowcaseHtml(
      [{ fullName: "a/b", description: "javascript:alert(1)" }],
      REQUEST,
      "en",
    ).html;
    expect(html).not.toContain("javascript:");
    expect(html).toContain("javascript&#58;");
  });

  it("drops an illegal repository name", () => {
    const output = buildFallbackShowcaseHtml(
      [
        { fullName: "not a repo" },
        { fullName: "a/b/c" },
        { fullName: "owner/../escape" },
        { fullName: "rust-lang/rust" },
      ],
      REQUEST,
      "en",
    );
    expect(output.repoCount).toBe(1);
  });

  it("drops a duplicated repository", () => {
    const output = buildFallbackShowcaseHtml(
      [{ fullName: "rust-lang/rust" }, { fullName: "Rust-Lang/Rust" }],
      REQUEST,
      "en",
    );
    expect(output.repoCount).toBe(1);
  });

  it("groups by language", () => {
    const output = buildFallbackShowcaseHtml(REPOS, REQUEST, "en");
    expect(output.groupCount).toBe(3);
  });

  it("keeps one group in flat mode", () => {
    const output = buildFallbackShowcaseHtml(REPOS, { ...REQUEST, groupBy: "flat" }, "en");
    expect(output.groupCount).toBe(1);
  });

  it("publishes the curator only when asked", () => {
    const hidden = buildFallbackShowcaseHtml(REPOS, REQUEST, "en").html;
    expect(hidden).not.toContain("octocat");
    const shown = buildFallbackShowcaseHtml(
      REPOS,
      { ...REQUEST, includeCuratorHandle: true, curatorHandle: "octocat" },
      "en",
    ).html;
    expect(shown).toContain("octocat");
  });

  it("truncates past the ceiling", () => {
    const many: ShowcaseModalRepoItem[] = [];
    for (let i = 0; i < 520; i += 1) many.push({ fullName: "owner/repo" + i });
    const output = buildFallbackShowcaseHtml(many, REQUEST, "en");
    expect(output.truncated).toBe(true);
    expect(output.repoCount).toBe(500);
  });

  it("reports its own byte size", () => {
    const output = buildFallbackShowcaseHtml(REPOS, REQUEST, "en");
    expect(output.byteLength).toBe(new TextEncoder().encode(output.html).length);
  });

  it("names the file with a safe slug", () => {
    expect(toShowcaseModalFilename("My Great Collection!")).toBe("my-great-collection.html");
  });

  it("falls back to a fixed name when the title is not sluggable", () => {
    expect(toShowcaseModalFilename("策展合集")).toBe("collection-showcase.html");
  });

  it("escapes the five html entities", () => {
    expect(escapeShowcaseModalHtml('<a href="x">&</a>')).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;",
    );
  });
});

describe("locales", () => {
  it.each(SHOWCASE_MODAL_LOCALES)("renders the whole dialog in %s", (locale) => {
    const copy = SHOWCASE_MODAL_STRINGS[locale];
    renderModal({ locale });
    expect(screen.getByRole("dialog", { name: copy.title }).lang).toBe(locale);
    expect(screen.getByLabelText(copy.titleLabel)).toBeTruthy();
    expect(screen.getByLabelText(copy.subtitleLabel)).toBeTruthy();
    expect(button(copy.copyHtml)).toBeTruthy();
    expect(button(copy.downloadHtml)).toBeTruthy();
    expect(screen.getByTestId("showcase-html-security").textContent).toContain(copy.securityBadge);
  });

  it("falls back to English for an unknown locale", () => {
    renderModal({ locale: "xx-YY" });
    expect(screen.getByRole("dialog", { name: en.title })).toBeTruthy();
  });

  it("falls back to English for a missing locale", () => {
    expect(resolveShowcaseModalLocale(undefined)).toBe("en");
  });

  it("resolves a traditional Chinese tag", () => {
    expect(resolveShowcaseModalLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(resolveShowcaseModalLocale("zh_TW")).toBe("zh-TW");
  });

  it("resolves a simplified Chinese tag", () => {
    expect(resolveShowcaseModalLocale("zh-Hans")).toBe("zh-CN");
    expect(resolveShowcaseModalLocale("zh-CN")).toBe("zh-CN");
  });

  it("resolves Japanese and Korean", () => {
    expect(resolveShowcaseModalLocale("ja")).toBe("ja");
    expect(resolveShowcaseModalLocale("ko")).toBe("ko");
  });

  it("has every string in every locale", () => {
    const keys = Object.keys(en).sort();
    for (const locale of SHOWCASE_MODAL_LOCALES) {
      const dict = SHOWCASE_MODAL_STRINGS[locale] as unknown as Record<string, string>;
      expect(Object.keys(dict).sort()).toEqual(keys);
      for (const key of keys) expect(dict[key]).not.toBe("");
    }
  });
});

describe("accessibility and layout", () => {
  it("keeps the visible text inside every accessible name", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    const labelled = Array.from(
      dialog.querySelectorAll<HTMLElement>("button, a, input, select, textarea"),
    ).filter((element) => element.hasAttribute("aria-label"));
    expect(labelled.length).toBeGreaterThan(0);
    for (const element of labelled) {
      const visible = (element.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!visible) continue;
      expect(element.getAttribute("aria-label") ?? "").toContain(visible);
    }
  });

  it("holds no hard coded colour", () => {
    expect(COMPONENT_SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(COMPONENT_SOURCE).not.toMatch(/rgb\(/);
    expect(COMPONENT_SOURCE).not.toMatch(/hsl\(/);
  });

  it("keeps the horizontal scroll away on a narrow screen", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    const scroller = dialog.querySelector(".overflow-x-hidden");
    expect(scroller).not.toBeNull();
    expect(frame().className).toContain("min-w-0");
    expect(screen.getByTestId("showcase-html-source").className).toContain("min-w-0");
  });

  it("exposes the dialog as a modal with a label", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.textContent).toBe(en.title);
  });
});